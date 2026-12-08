// MQTT request payloads. Printers with Bambu's authorization firmware refuse all but status requests
// (and, in practice, the light) unless Developer Mode is on.

export type Command =
  | { kind: "pushall" }
  | { kind: "version" }
  | { kind: "pause" }
  | { kind: "resume" }
  | { kind: "stop" }
  | { kind: "light"; on: boolean }
  | { kind: "speed"; level: number }
  | { kind: "nozzle"; target: number }
  | { kind: "bed"; target: number }
  | { kind: "fan"; percent: number };

export type Request = { body: Record<string, unknown>; section: string; name: string; sequence: string };

/** The request, where its reply arrives, and the `command` name the printer echoes there. */
export function payload(command: Command): Request {
  const sequence_id = String(Date.now() % 1_000_000);
  return { ...request(command, sequence_id), sequence: sequence_id };
}

function request(command: Command, sequence_id: string): Omit<Request, "sequence"> {
  const print = (name: string, extra: Record<string, unknown> = {}) =>
    ({ body: { print: { sequence_id, command: name, ...extra } }, section: "print", name });
  const gcode = (line: string) => print("gcode_line", { param: `${line}\n` });
  switch (command.kind) {
    case "pushall":
      return { body: { pushing: { sequence_id, command: "pushall", version: 1, push_target: 1 } }, section: "pushing", name: "pushall" };
    case "version":
      return { body: { info: { sequence_id, command: "get_version" } }, section: "info", name: "get_version" };
    case "pause":
    case "resume":
    case "stop":
      return print(command.kind, { param: "" });
    case "light":
      return {
        body: {
          system: {
            sequence_id, command: "ledctrl", led_node: "chamber_light", led_mode: command.on ? "on" : "off",
            led_on_time: 500, led_off_time: 500, loop_times: 0, interval_time: 0
          }
        },
        section: "system",
        name: "ledctrl"
      };
    case "speed":
      return print("print_speed", { param: String(Math.min(4, Math.max(1, Math.round(command.level)))) });
    case "nozzle":
      return gcode(`M104 S${Math.round(command.target)}`);
    case "bed":
      return gcode(`M140 S${Math.round(command.target)}`);
    case "fan":
      return gcode(`M106 P1 S${Math.round((Math.min(100, Math.max(0, command.percent)) / 100) * 255)}`);
  }
}
