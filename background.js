importScripts('libs/mqtt.min.js', 'icon.js');

const MQTT = mqtt;
let mqttClient = null;
let isRunning = false;

// Toolbar icon: shows a red dot while a meeting is detected
const iconCache = {};
function updateToolbarIcon(inMeeting) {
  const key = inMeeting ? 'meeting' : 'idle';
  if (!iconCache[key]) {
    iconCache[key] = {};
    for (const size of [16, 32]) {
      iconCache[key][size] = new ImageData(renderIcon(size, inMeeting), size, size);
    }
  }
  chrome.action.setIcon({ imageData: iconCache[key] });
  chrome.action.setTitle({ title: inMeeting ? 'Meet Detector – in a meeting' : 'Meet Detector' });
}

function disconnectMqtt() {
  const client = mqttClient;
  if (!client) return;
  mqttClient = null;  // clear right away so a new connection is not overwritten by the callback
  const statusTopic = client.options && client.options.will && client.options.will.topic;
  if (client.connected && statusTopic) {
    client.publish(statusTopic, 'offline', { retain: true, qos: 1 });
  }
  client.end(false, () => console.log('MQTT disconnected'));
}

// Base topic without leading/trailing slashes; falls back to "meetdetector" when empty
function getBaseTopic(settings) {
  const topic = (settings.mqttTopic || '').trim().replace(/^\/+|\/+$/g, '');
  return topic || 'meetdetector';
}

// Stable ID for Home Assistant (only a-z, 0-9, _ and - are allowed in discovery object IDs)
function getDeviceId(settings) {
  const raw = (settings.mqttClientId || 'meetdetector').toLowerCase();
  return raw.replace(/[^a-z0-9_-]/g, '_');
}

// Home Assistant MQTT discovery: creates a "Meet Detector" device with two entities
function publishHomeAssistantDiscovery(client, settings) {
  const base = getBaseTopic(settings);
  const id = getDeviceId(settings);
  const device = {
    identifiers: [id],
    name: 'Meet Detector',
    manufacturer: 'Meet Detector',
    model: 'Chrome Extension',
    sw_version: chrome.runtime.getManifest().version
  };
  const availability = {
    availability_topic: `${base}/status`,
    payload_available: 'online',
    payload_not_available: 'offline'
  };

  const entities = [
    ['binary_sensor', 'in_meeting', {
      name: 'In meeting',
      state_topic: `${base}/inMeeting`,
      payload_on: 'true',
      payload_off: 'false',
      device_class: 'occupancy',
      icon: 'mdi:video'
    }],
    ['sensor', 'last_meeting_duration', {
      name: 'Last meeting duration',
      state_topic: `${base}/duration`,
      device_class: 'duration',
      unit_of_measurement: 's',
      icon: 'mdi:timer-outline'
    }]
  ];

  for (const [component, key, config] of entities) {
    const payload = { ...config, ...availability, unique_id: `${id}_${key}`, device };
    client.publish(`homeassistant/${component}/${id}/${key}/config`, JSON.stringify(payload), { retain: true });
  }
}

function connectToMqtt() {
  chrome.storage.local.get(["mqttEnabled", "mqttBroker", "mqttTopic", "mqttClientId", "mqttUsername", "mqttPassword"], (settings) => {
    if (settings.mqttEnabled) {
      const base = getBaseTopic(settings);
      try {
        mqttClient = MQTT.connect(settings.mqttBroker, {
          clientId: settings.mqttClientId,
          keepalive: 5,
          username: settings.mqttUsername,
          password: settings.mqttPassword,
          reconnectPeriod: 5000,  // auto-reconnect every 5s
          // broker marks the device offline if the connection drops
          will: { topic: `${base}/status`, payload: 'offline', retain: true, qos: 1 }
        });

        const client = mqttClient;
        client.on('connect', () => {
          console.log('Connected with MQTT broker!');
          client.publish(`${base}/status`, 'online', { retain: true, qos: 1 });
          publishHomeAssistantDiscovery(client, settings);
          // publish current state right away so the topic exists before the first state change
          chrome.storage.local.get(["isInMeeting"], (state) => {
            client.publish(`${base}/inMeeting`, String(!!state.isInMeeting), { retain: true });
          });
        });
        client.on('error', (err) => console.error('MQTT Error:', err));
        client.on('close', () => console.warn('MQTT connection closed.'));
      } catch (err) {
        console.error('Failed to connect to MQTT:', err);
      }
    }
  });
}

function sendMqttMessage(isInMeet, meetingDuration) {
  chrome.storage.local.get(["mqttEnabled", "mqttTopic"], (settings) => {
    if (settings.mqttEnabled && mqttClient && mqttClient.connected) {
      const base = getBaseTopic(settings);
      try {
        mqttClient.publish(`${base}/inMeeting`, String(isInMeet), { retain: true });
        if (!isInMeet) {
          // duration is only known when a meeting ends; keep the last value otherwise
          mqttClient.publish(`${base}/duration`, String(meetingDuration), { retain: true });
        }
        console.log(`MQTT published: inMeet=${isInMeet}, duration=${meetingDuration}s`);
      } catch (err) {
        console.error("Failed to publish MQTT message", err);
      }
    }
  });
}

function sendHttpPostMessage(isInMeet) {
  chrome.storage.local.get(["httpEnabled", "httpUrl"], (settings) => {
    if (settings.httpEnabled && settings.httpUrl) {
      fetch(settings.httpUrl, {
        method: "POST",
        mode: 'no-cors',
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isInMeet })
      }).catch((error) => {
        console.error("Error sending HTTP POST request", error);
      });
    }
  });
}

function checkMeetState() {
  if (isRunning) return;

  isRunning = true;

  chrome.storage.local.get(["isInMeeting", "timestampMeetingStarted"], (meetingState) => {
    const oldIsInMeeting = meetingState.isInMeeting || false;
    const oldTimestamp = meetingState.timestampMeetingStarted || 0;

    chrome.tabs.query({}, (tabs) => {
      let isNowInMeeting = false;

      for (let tab of tabs) {
        if (tab.url && tab.url.startsWith("https://meet.google.com/")) {
          isNowInMeeting = true;
          break;
        }
      }

      updateToolbarIcon(isNowInMeeting);

      if (isNowInMeeting === oldIsInMeeting) {
        isRunning = false;
        return;
      }

      let newTimestamp = isNowInMeeting ? Date.now() : 0;
      let duration = 0;

      if (!isNowInMeeting && oldTimestamp) {
        duration = Math.floor((Date.now() - oldTimestamp) / 1000); // Duration in seconds
      }

      const newMeetingState = {
        isInMeeting: isNowInMeeting,
        timestampMeetingStarted: newTimestamp
      };

      sendHttpPostMessage(isNowInMeeting);
      sendMqttMessage(isNowInMeeting, duration);

      chrome.storage.local.set(newMeetingState, () => {
        console.log(`Meeting state changed to: ${isNowInMeeting} (duration: ${duration}s)`);
        isRunning = false;
      });
    });
  });
}

// Reactions to browser events
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.url) checkMeetState();
});

chrome.tabs.onActivated.addListener(() => checkMeetState());
chrome.tabs.onRemoved.addListener(() => checkMeetState());

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message === 'updatedSettings') {
    disconnectMqtt();
    connectToMqtt();
    sendResponse({ ok: true });
  }
});

// Clicking the toolbar icon opens the settings
chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());

// Initialize
connectToMqtt();
checkMeetState();
