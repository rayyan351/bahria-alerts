export interface Logger {
  info(message: string, data?: Record<string, unknown>): void;
  warn(message: string, data?: Record<string, unknown>): void;
  error(message: string, data?: Record<string, unknown>): void;
}

const line = (level: string, message: string, data?: Record<string, unknown>) =>
  `${new Date().toISOString()} ${level} ${message}${data && Object.keys(data).length ? " " + JSON.stringify(data) : ""}`;

/** Callers must only pass safe data: codes, counts and titles. Never credentials, cookies or tokens. */
export const consoleLogger: Logger = {
  info: (m, d) => console.log(line("INFO ", m, d)),
  warn: (m, d) => console.warn(line("WARN ", m, d)),
  error: (m, d) => console.error(line("ERROR", m, d)),
};

export const silentLogger: Logger = { info() {}, warn() {}, error() {} };
