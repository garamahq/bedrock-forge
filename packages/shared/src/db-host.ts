export interface ParsedMysqlHost {
  host: string;
  port?: number;
  socket?: string;
}

/**
 * Parse WordPress DB_HOST formats (hostname, host:port, localhost:/path/to/sock,
 * :/path/to/sock, [ipv6], [ipv6]:port) into separate MySQL client options.
 */
export function parseMysqlHost(
  rawHost: string,
  rawPort?: string | number | null,
): ParsedMysqlHost {
  const trimmed = rawHost.trim();
  if (!trimmed) {
    throw new Error("DB_HOST cannot be empty");
  }

  let host = trimmed;
  let port: number | undefined;
  if (rawPort !== undefined && rawPort !== null && String(rawPort).trim() !== "") {
    const parsedPort = Number(rawPort);
    if (Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535) {
      port = parsedPort;
    }
  }
  let socket: string | undefined;

  if (trimmed.startsWith("[")) {
    const match = trimmed.match(/^\[([^\]]+)\](?::(\d+))?$/);
    if (!match) {
      throw new Error(`Invalid IPv6 DB_HOST format: ${trimmed}`);
    }
    host = match[1];
    if (match[2]) {
      const p = Number(match[2]);
      if (!Number.isInteger(p) || p <= 0 || p > 65535) {
        throw new Error(`Invalid port in DB_HOST: ${trimmed}`);
      }
      port = p;
    }
  } else if (trimmed.startsWith("/")) {
    host = "localhost";
    socket = trimmed;
  } else {
    const firstColon = trimmed.indexOf(":");
    const lastColon = trimmed.lastIndexOf(":");
    if (firstColon !== -1 && firstColon === lastColon) {
      const h = trimmed.slice(0, firstColon);
      const rest = trimmed.slice(firstColon + 1);
      if (rest.startsWith("/")) {
        host = h || "localhost";
        socket = rest;
      } else if (/^\d+$/.test(rest)) {
        const p = Number(rest);
        if (!Number.isInteger(p) || p <= 0 || p > 65535) {
          throw new Error(`Invalid port in DB_HOST: ${trimmed}`);
        }
        host = h || "127.0.0.1";
        port = p;
      } else {
        throw new Error(`Unsupported DB_HOST port/socket syntax: ${trimmed}`);
      }
    }
  }

  return {
    host,
    ...(port !== undefined ? { port } : {}),
    ...(socket !== undefined ? { socket } : {}),
  };
}

/**
 * Quote a scalar option value for MySQL/MariaDB `.my.cnf` files so `#`, `;`,
 * spaces, quotes, and backslashes are preserved verbatim instead of being
 * truncated as inline comments.
 */
export function quoteMysqlCnfValue(raw: string): string {
  const sanitized = raw.replace(/[\r\n]/g, "");
  if (!/[#;"'\\\s]/.test(sanitized)) {
    return sanitized;
  }
  const escaped = sanitized.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  return `"${escaped}"`;
}

/**
 * Build `[client]` lines for a temporary `.my.cnf` file.
 */
export function buildMysqlClientCnfLines(creds: {
  dbUser: string;
  dbPassword?: string;
  dbHost: string;
  dbPort?: string | number | null;
  dbName?: string;
}): string[] {
  const parsed = parseMysqlHost(creds.dbHost, creds.dbPort);
  const lines = [
    "[client]",
    `user=${quoteMysqlCnfValue(creds.dbUser)}`,
    `password=${quoteMysqlCnfValue(creds.dbPassword ?? "")}`,
    `host=${quoteMysqlCnfValue(parsed.host)}`,
  ];
  if (parsed.port !== undefined) {
    lines.push(`port=${parsed.port}`);
  }
  if (parsed.socket !== undefined) {
    lines.push(`socket=${quoteMysqlCnfValue(parsed.socket)}`);
  }
  if (creds.dbName) {
    lines.push(`database=${quoteMysqlCnfValue(creds.dbName)}`);
  }
  return lines;
}

/**
 * Append an actionable packet-limit hint when MySQL/mysqldump fails due to
 * `max_allowed_packet` or `MySQL server has gone away`.
 */
export function formatMysqlPacketHint(output: string, stage: string): string {
  const lower = output.toLowerCase();
  if (
    lower.includes("max_allowed_packet") ||
    lower.includes("got a packet bigger than")
  ) {
    return ` [Hint: ${stage} exceeded MySQL max_allowed_packet — increase max_allowed_packet on the MySQL server/client]`;
  }
  if (
    lower.includes("mysql server has gone away") ||
    lower.includes("error 2006")
  ) {
    return ` [Hint: ${stage} lost connection (MySQL server has gone away) — check server max_allowed_packet or wait_timeout]`;
  }
  return "";
}
