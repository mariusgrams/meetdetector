importScripts('libs/mqtt.min.js');

const MQTT = mqtt;
let mqttClient = null;
let isRunning = false;

function disconnectMqtt() {
  if (mqttClient) {
    mqttClient.end(true, () => {
      console.log('MQTT disconnected');
      mqttClient = null;
    });
  }
}

function connectToMqtt() {
  chrome.storage.local.get(["mqttEnabled", "mqttBroker", "mqttClientId", "mqttUsername", "mqttPassword"], (settings) => {
    if (settings.mqttEnabled) {
      try {
        mqttClient = MQTT.connect(settings.mqttBroker, {
          clientId: settings.mqttClientId,
          keepalive: 5,
          username: settings.mqttUsername,
          password: settings.mqttPassword,
          reconnectPeriod: 5000  // auto-reconnect every 5s
        });

        mqttClient.on('connect', () => console.log('Connected with MQTT broker!'));
        mqttClient.on('error', (err) => console.error('MQTT Error:', err));
        mqttClient.on('close', () => console.warn('MQTT connection closed.'));
      } catch (err) {
        console.error('Failed to connect to MQTT:', err);
      }
    }
  });
}

function sendMqttMessage(isInMeet, meetingDuration) {
  chrome.storage.local.get(["mqttEnabled", "mqttTopic"], (settings) => {
    if (settings.mqttEnabled && mqttClient && mqttClient.connected) {
      try {
        mqttClient.publish(`${settings.mqttTopic}/inMeeting`, String(isInMeet), { retain: true });
        mqttClient.publish(`${settings.mqttTopic}/duration`, String(meetingDuration), { retain: true });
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
  }
});

// Initialize
connectToMqtt();
checkMeetState();
