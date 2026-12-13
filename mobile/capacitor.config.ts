import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.seventeenrobots.trackr",
  appName: "Trackr",
  webDir: "../web/dist",
  backgroundColor: "#191919",
  server: {
    // Allow direct connections to Tailscale MagicDNS (*.ts.net), Tailscale CGNAT IPs, and LAN servers
    allowNavigation: ["*.ts.net", "100.*", "192.168.*", "10.*", "localhost", "127.0.0.1"],
    cleartext: true,
  },
  ios: {
    contentInset: "automatic",
    preferredContentMode: "mobile",
    scheme: "trackr",
  },
  android: {
    backgroundColor: "#191919",
    allowMixedContent: true,
  },
  plugins: {
    Keyboard: {
      resize: "body",
      style: "DARK",
      resizeOnFullScreen: true,
    },
    StatusBar: {
      style: "DARK",
      backgroundColor: "#191919",
    },
  },
};

export default config;
