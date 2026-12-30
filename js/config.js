// Free public MQTT relays that pass (encrypted) messages between browsers.
// The game uses every relay it can reach, so it keeps working if some are down.
export const RELAYS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://mqtt.eclipseprojects.io:443/mqtt',
  'wss://test.mosquitto.org:8081/mqtt',
];
