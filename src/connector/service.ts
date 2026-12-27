// What it takes to have the connector service start by itself when the user
// signs in to their computer: one small file for the system's own service
// manager, and the commands that load and unload it. Pure: this only builds
// text. connector/server.mjs writes the file and runs the commands.

export const SERVICE_LABEL = 'com.openagent.connector';

export interface ServiceInput {
  platform: string;
  home: string;
  /** The node program and the connector script, as absolute paths. */
  node: string;
  script: string;
  port: number;
  /** The PATH of the terminal that installs it, so Claude Code is found the same way. */
  pathEnv: string;
  logFile: string;
}

export interface ServicePlan {
  file: string;
  content: string;
  /** Commands to run after writing the file, in order. */
  start: string[][];
  /** Commands to run before deleting the file, in order. */
  stop: string[][];
}

const xml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function launchdPlist(input: ServiceInput): string {
  const strings = (values: string[]): string => values.map((value) => `    <string>${xml(value)}</string>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${SERVICE_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${strings([input.node, input.script, '--serve'])}
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>${xml(input.pathEnv)}</string>
    <key>OPENAGENT_PORT</key>
    <string>${input.port}</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>ThrottleInterval</key>
  <integer>30</integer>
  <key>StandardErrorPath</key>
  <string>${xml(input.logFile)}</string>
  <key>StandardOutPath</key>
  <string>${xml(input.logFile)}</string>
</dict>
</plist>
`;
}

/** Quotes one value for a systemd unit file. */
const unitQuote = (text: string): string => `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/%/g, '%%')}"`;

function systemdUnit(input: ServiceInput): string {
  return `[Unit]
Description=OpenAgent connector (lets agent apps on this computer use your browser)

[Service]
ExecStart=${unitQuote(input.node)} ${unitQuote(input.script)} --serve
Environment=${unitQuote(`PATH=${input.pathEnv}`)}
Environment=OPENAGENT_PORT=${input.port}
Restart=on-failure
RestartSec=30
StandardOutput=append:${input.logFile}
StandardError=append:${input.logFile}

[Install]
WantedBy=default.target
`;
}

/** Returns null on a system this does not know how to set up (Windows, for now). */
export function servicePlan(input: ServiceInput): ServicePlan | null {
  if (input.platform === 'darwin') {
    const file = `${input.home}/Library/LaunchAgents/${SERVICE_LABEL}.plist`;
    return {
      file,
      content: launchdPlist(input),
      start: [['launchctl', 'load', '-w', file]],
      stop: [['launchctl', 'unload', '-w', file]],
    };
  }
  if (input.platform === 'linux') {
    const unit = 'openagent-connector.service';
    return {
      file: `${input.home}/.config/systemd/user/${unit}`,
      content: systemdUnit(input),
      start: [['systemctl', '--user', 'daemon-reload'], ['systemctl', '--user', 'enable', '--now', unit]],
      stop: [['systemctl', '--user', 'disable', '--now', unit]],
    };
  }
  return null;
}
