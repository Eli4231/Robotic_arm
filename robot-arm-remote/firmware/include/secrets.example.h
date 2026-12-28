#pragma once
// Copy this file to secrets.h (ignored by git) and fill in your network. 2.4GHz only.
#define WIFI_SSID "your-network-name"
#define WIFI_PASSWORD "your-network-password"

// The task server. On a local network: the address of the computer that runs it, without encryption.
#define SERVER_HOST "192.168.1.10"
#define SERVER_PORT 8080
#define SERVER_TLS false
// In the cloud: the domain name, port 443 and SERVER_TLS true.

// The same value as CONTROLLER_KEY in server/.env.
#define CONTROLLER_KEY ""
