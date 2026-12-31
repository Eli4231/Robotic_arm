#pragma once
// Copy this file to secrets.h (ignored by git) and fill in your network. 2.4GHz only.
#define WIFI_SSID "your-network-name"
#define WIFI_PASSWORD "your-network-password"
// Optional: more networks the arm may be taken to (up to two). It joins whichever is in range.
// #define WIFI_SSID_2 "phone-hotspot"
// #define WIFI_PASSWORD_2 "its-password"
// #define WIFI_SSID_3 "another-network"
// #define WIFI_PASSWORD_3 "its-password"

// The task server. On a local network: the name of the computer that runs it, ending in .local (see the
// computer's name in Settings > System > About), without encryption. The arm looks it up on every network.
// A fixed address such as "192.168.1.10" also works, but is then right for one network only. Use the
// .local name only on your own network or hotspot: another computer there could answer to that name.
#define SERVER_HOST "my-computer.local"
#define SERVER_PORT 8080
#define SERVER_TLS false
// In the cloud: the domain name, port 443 and SERVER_TLS true.

// The same value as CONTROLLER_KEY in server/.env.
#define CONTROLLER_KEY ""
