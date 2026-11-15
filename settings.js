document.addEventListener("DOMContentLoaded", () => {
	  console.log(`Settings page loaded!`);
	
      const mqttEnabledCheckbox = document.getElementById("mqtt-enabled");
      const mqttSettings = document.getElementById("mqtt-settings");

      const httpEnabledCheckbox = document.getElementById("http-enabled");
      const httpSettings = document.getElementById("http-settings");

      const saveButton = document.getElementById("save-settings");

      // generate a random Client ID for MQTT if not already set
      const generateRandomClientId = () => `client-${Math.random().toString(16).substring(2, 10)}`;

      // load saved settings
      chrome.storage.local.get([
        "mqttEnabled", "mqttBroker", "mqttTopic", "mqttClientId", "mqttUsername", "mqttPassword", "httpEnabled", "httpUrl", "httpPayload", "httpParameterType", "httpParameterValue"
      ], (settings) => {
        mqttEnabledCheckbox.checked = settings.mqttEnabled || false;
        httpEnabledCheckbox.checked = settings.httpEnabled || false;

        document.getElementById("mqtt-broker").value = settings.mqttBroker || "";
        document.getElementById("mqtt-topic").value = settings.mqttTopic || "";
        document.getElementById("mqtt-client-id").value = settings.mqttClientId || generateRandomClientId();
        document.getElementById("mqtt-username").value = settings.mqttUsername || "";
        document.getElementById("mqtt-password").value = settings.mqttPassword || "";

        document.getElementById("http-url").value = settings.httpUrl || "";

        updateSectionVisibility();
      });

      // toggle settings visibility
      mqttEnabledCheckbox.addEventListener("change", updateSectionVisibility);
      httpEnabledCheckbox.addEventListener("change", updateSectionVisibility);

      function updateSectionVisibility() {
        mqttSettings.style.display = mqttEnabledCheckbox.checked ? "block" : "none";
        httpSettings.style.display = httpEnabledCheckbox.checked ? "block" : "none";
      }

      // short "Saved" note next to the save button instead of a blocking alert()
      const saveStatus = document.getElementById("save-status");
      let saveStatusTimer = null;
      function showSaved(text) {
        saveStatus.textContent = text;
        clearTimeout(saveStatusTimer);
        saveStatusTimer = setTimeout(() => { saveStatus.textContent = ""; }, 3000);
      }

      // show / hide password
      const passwordInput = document.getElementById("mqtt-password");
      const togglePasswordButton = document.getElementById("toggle-password");
      togglePasswordButton.addEventListener("click", () => {
        const show = passwordInput.type === "password";
        passwordInput.type = show ? "text" : "password";
        togglePasswordButton.textContent = show ? "Hide" : "Show";
      });

      // test MQTT connection with the values currently entered (not necessarily saved)
      const testMqttButton = document.getElementById("test-mqtt");
      const testMqttStatus = document.getElementById("mqtt-test-status");

      function setTestStatus(text, state) {
        testMqttStatus.textContent = text;
        testMqttStatus.className = `test-status ${state}`;
      }

      // Turns common mistakes into a valid WebSocket URL, e.g.
      // "ws://http://192.168.1.5:1884" or "http://192.168.1.5:1884" -> "ws://192.168.1.5:1884",
      // "https://host:8884" -> "wss://host:8884", "192.168.1.5:1884" -> "ws://192.168.1.5:1884".
      function normalizeBrokerUrl(raw) {
        let url = (raw || "").trim();
        if (!url) return "";
        let secure = false;
        url = url.replace(/^wss?:\/*/i, (m) => { secure = /^wss/i.test(m); return ""; });
        url = url.replace(/^https?(:\/*|\/+)/i, (m) => { if (/^https/i.test(m)) secure = true; return ""; });
        return (secure ? "wss://" : "ws://") + url;
      }

      const brokerInput = document.getElementById("mqtt-broker");
      function readBrokerInput() {
        const normalized = normalizeBrokerUrl(brokerInput.value);
        brokerInput.value = normalized;
        return normalized;
      }

      testMqttButton.addEventListener("click", () => {
        const config = {
          broker: readBrokerInput(),
          clientId: document.getElementById("mqtt-client-id").value.trim(),
          username: document.getElementById("mqtt-username").value,
          password: document.getElementById("mqtt-password").value,
        };

        if (!config.broker) {
          setTestStatus("Please enter a broker URL first.", "error");
          return;
        }
        if (!/^wss?:\/\//i.test(config.broker)) {
          setTestStatus("The broker URL has to start with ws:// or wss://.", "error");
          return;
        }

        testMqttButton.disabled = true;
        setTestStatus("Connecting…", "pending");

        testMqttConnection(config).then((result) => {
          testMqttButton.disabled = false;
          if (result.success) {
            setTestStatus("Connected successfully.", "success");
          } else {
            setTestStatus(`Could not connect: ${result.error}`, "error");
          }
        });
      });

      // Opens a temporary connection to check that the broker is reachable and accepts the
      // credentials. Uses its own client ID so the extension's regular connection is not kicked.
      function testMqttConnection(config) {
        const TIMEOUT_MS = 10000;

        return new Promise((resolve) => {
          let client = null;
          let finished = false;
          let timer = null;

          const finish = (result) => {
            if (finished) return;
            finished = true;
            clearTimeout(timer);
            try {
              if (client) client.end(true);
            } catch (e) { /* ignore */ }
            resolve(result);
          };

          try {
            client = mqtt.connect(config.broker, {
              clientId: `${config.clientId || "meetdetector"}-test-${Math.random().toString(16).substring(2, 8)}`,
              username: config.username || undefined,
              password: config.password || undefined,
              keepalive: 5,
              connectTimeout: TIMEOUT_MS,
              reconnectPeriod: 0 // no retries during a test
            });
          } catch (err) {
            finish({ success: false, error: err.message || String(err) });
            return;
          }

          timer = setTimeout(() => finish({ success: false, error: "Timeout – broker did not respond." }), TIMEOUT_MS);

          client.on("connect", () => finish({ success: true }));
          client.on("error", (err) => finish({ success: false, error: err.message || String(err) }));
          client.on("close", () => finish({ success: false, error: "Connection closed – broker unreachable or connection refused." }));
        });
      }

      // save settings
      saveButton.addEventListener("click", () => {
        const settings = {
          mqttEnabled: mqttEnabledCheckbox.checked,
          mqttBroker: readBrokerInput(),
          mqttTopic: document.getElementById("mqtt-topic").value,
          mqttClientId: document.getElementById("mqtt-client-id").value,
          mqttUsername: document.getElementById("mqtt-username").value,
          mqttPassword: document.getElementById("mqtt-password").value,
          httpEnabled: httpEnabledCheckbox.checked,
          httpUrl: document.getElementById("http-url").value,
        };

        chrome.storage.local.set(settings, () => {
          showSaved("Saved.");
        });
		
		// notify background class
		chrome.runtime.sendMessage('updatedSettings', (response) => {
          console.log('received user data', response);
        });
		
      });
    });