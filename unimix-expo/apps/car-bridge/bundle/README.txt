UNIMIX CAR BRIDGE  -  lets Claude read your car live (read-only)
==================================================================
Needs: Node.js 18 or newer. Nothing else to install.
Files: car-bridge.cjs + the "profiles" folder next to it.

1) PICK HOW THE COMPUTER REACHES THE ADAPTER
   WiFi ELM327 adapter   join its WiFi, then   --car tcp://192.168.0.10:35000   (check your adapter's IP/port)
   Phone as the bridge   UniMix app > Bridge tab > Start (Bluetooth adapter connected, phone hotspot on);
                         join the phone's hotspot, then  --car tcp://<phone hotspot address>:35000
   Bluetooth/USB on PC   pair the adapter, note its COM port, then  --car serial:COM5
                         (serial needs:  npm install serialport  in this folder)
   Let it search         --car auto   (finds the phone bridge or WiFi adapter on your network)
   Try it without a car  --car sim

2a) CLAUDE DESKTOP (same computer)
   Settings > Developer > Edit Config, add:
   {
     "mcpServers": {
       "car": {
         "command": "node",
         "args": ["C:\\path\\to\\car-bridge.cjs", "--car", "tcp://192.168.0.10:35000"]
       }
     }
   }
   Restart Claude Desktop, then ask: "Scan my car and tell me what you find."

2b) CLAUDE CODE
   claude mcp add car -- node /path/to/car-bridge.cjs --car tcp://192.168.0.10:35000

2c) CLAUDE IN THE BROWSER / PHONE APP (claude.ai custom connector)
   node car-bridge.cjs --car tcp://192.168.0.10:35000 --http 8790
   It prints a private path /mcp/<token>. Expose port 8790 with an HTTPS tunnel
   (e.g. cloudflared or Tailscale Funnel), then in Claude: Customize > Connectors >
   + Add > Add custom connector, URL = https://<tunnel>/mcp/<token>.
   Anyone with that URL can read the car: keep it private, stop the tunnel when done.

SAFETY
   Read-only. Writing, flashing, resets, security access and session changes are blocked in code.
   Clearing codes is off unless you start with --allow-clear (and Claude must send "CLEAR CODES").
   Deep scan (all modules) runs only with the engine OFF and ignition ON.
   Nobody should look at a screen while driving: use a passenger or a parked car.
   Every request and raw reply is saved in car-logs/ so a session can be studied later.
