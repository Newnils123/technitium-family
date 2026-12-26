import { randomBytes } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { backUp } from "./backups.ts";
import type { Configuration } from "./configuration.ts";
import { addProfiles, readBlocking, writeBlocking } from "./profiles.ts";
import { Technitium } from "./technitium.ts";

const SCHEDULE_ACCOUNT = "schedules";

export interface Options {
  configuration: Configuration;
  dataDir: string;
  tokenPath: string;
  technitiumUrl: string;
  user: string;
  password: string;
}

/** Prepares Technitium. Can be run again: it only adds what is missing. */
export async function prepare(o: Options, say: (message: string) => void = console.log): Promise<void> {
  const dns = new Technitium(o.technitiumUrl);
  await dns.signIn(o.user, o.password);
  try {
    await limitTraces(dns);
    say("Privacy: queries are not logged, statistics stay in memory only.");
    say(await prepareProfiles(dns, o));
    say(await prepareScheduleAccess(dns, o.tokenPath));
  } finally {
    await dns.signOut();
  }
}

/** No trace of visited sites on disk. Only server errors are kept, for 7 days. */
async function limitTraces(dns: Technitium): Promise<void> {
  await dns.call("settings/set", {
    logQueries: "false",
    ignoreResolverLogs: "true",
    maxLogFileDays: "7",
    enableInMemoryStats: "true",
    maxStatFileDays: "1",
  });
}

async function prepareProfiles(dns: Technitium, o: Options): Promise<string> {
  const current = await readBlocking(dns);
  const { config, added, conflicts } = addProfiles(current, o.configuration.profiles);
  if (added.length === 0) return "Profiles: all present already, nothing changed.";
  const copy = backUp(join(o.dataDir, "backups"), { config: current });
  await writeBlocking(dns, config);
  return [`Profiles added: ${added.join(", ")}. Previous configuration: ${copy}`, ...conflicts.map((c) => `WARNING, to fix on the page: ${c}`)].join("\n");
}

/** Creates an account that can only modify DNS apps, and stores its token for the schedules. */
async function prepareScheduleAccess(dns: Technitium, tokenPath: string): Promise<string> {
  if (existsSync(tokenPath)) return "Schedules: limited access already in place.";
  const { users } = await dns.call<{ users: { username: string }[] }>("admin/users/list");
  if (!users.some((u) => u.username === SCHEDULE_ACCOUNT)) {
    // Random password, never kept: only the token is used.
    await dns.call("admin/users/create", {
      user: SCHEDULE_ACCOUNT,
      displayName: "Schedules (automatic)",
      pass: randomBytes(32).toString("base64url"),
    });
  }
  await dns.call("admin/permissions/set", { section: "Apps", userPermissions: await permissionsWithSchedules(dns) });
  const { token } = await dns.call<{ token: string }>("admin/sessions/createToken", { user: SCHEDULE_ACCOUNT, tokenName: "technitium-familly" });
  writeFileSync(tokenPath, token, { mode: 0o600 });
  return "Schedules: limited access created, active within a minute.";
}

interface UserPermission {
  username: string;
  canView: boolean;
  canModify: boolean;
  canDelete: boolean;
}

/** The API replaces the whole list, so existing permissions are sent again. */
async function permissionsWithSchedules(dns: Technitium): Promise<string> {
  const { userPermissions } = await dns.call<{ userPermissions: UserPermission[] }>("admin/permissions/get", { section: "Apps" });
  return [...userPermissions.filter((p) => p.username !== SCHEDULE_ACCOUNT), { username: SCHEDULE_ACCOUNT, canView: true, canModify: true, canDelete: false }]
    .map((p) => [p.username, p.canView, p.canModify, p.canDelete].join("|"))
    .join("|");
}
