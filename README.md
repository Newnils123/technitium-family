# Technitium Familly

**Family DNS filtering for [Technitium DNS Server](https://technitium.com/dns/), set up with a mouse.**

Block ads, dangerous sites, adult content and apps such as TikTok or Roblox, with different rules for
each person and each time of day. Everything is on one page, in English or French, and no history of
visited sites is kept.

![Page of a profile: switches, devices and schedules](docs/profile.png)

## Is it for you?

It may help if you:

- want different rules for the children, the parents, the TV and the guests;
- want games or social networks to stop at night, without touching each device;
- already use Technitium, but find its blocking settings hard to edit by hand;
- are leaving a paid filtering service and want to keep control of your data.

You need a machine that is always on, Docker, and a network that lets you choose its DNS server.

## What it does

For each profile, the page shows:

| | |
|---|---|
| **Filtering** | One switch to turn everything on or off |
| **SafeSearch** | Hides adult results on Google, Bing, DuckDuckGo, Brave, Ecosia, Qwant and Pixabay |
| **Template** | A starting point: Essential, Standard, Family, Strict, or TV and devices |
| **Devices** | The address ranges and devices that follow the profile, each with a name |
| **Schedules** | Apps blocked at certain times, nights included |
| **Applications** | 75 apps to block or allow in one click, and your own groups of sites |
| **Block lists** | Threats, ads, adult content, gambling, piracy, telemetry of common brands… |
| **Sites** | Always blocked, or always allowed |

![Applications of a profile, blocked at all times or by a schedule](docs/applications.png)

When a site does not work, a separate tab explains why:

- **Check a site** names the rule that blocks it in each profile, with a button to allow it.
- **Troubleshoot live** lifts the filtering of a profile for 5 minutes and lists everything it would
  have blocked, even after a redirect. The *Threats* list stays active if the profile uses it.

![Diagnosis of a site, profile by profile](docs/diagnosis.png)

A single program without dependencies serves the page and applies the schedules. Technitium remains the
reference: a change made in its console also appears here.

## Installation

### What you need

- Technitium DNS Server 15.5 or later, with the **Advanced Blocking** app installed
  (*Apps → App Store* in its console)
- Docker with Compose
- An HTTPS reverse proxy such as Caddy or Traefik: signing in does not work without HTTPS
- One fixed address range, or fixed addresses, for each profile

### Steps

1. Get the example files:

   ```sh
   git clone https://github.com/Newnils123/technitium-familly.git
   cd technitium-familly
   cp compose.example.yml compose.yml
   cp config/profiles.example.json config/profiles.json
   ```

2. Set `TECHNITIUM_URL` in `compose.yml`, then your profiles and networks in `config/profiles.json`.
   Git ignores both files, because they describe your home.

3. Create the data folder and start:

   ```sh
   mkdir data && sudo chown 1000:1000 data
   docker compose up -d
   ```

4. Prepare Technitium. The password is read on standard input and is not kept, so it does not stay in
   the history of your terminal:

   ```sh
   read -rs PASSWORD   # type the Technitium password, then Enter
   printf %s "$PASSWORD" | docker compose exec -T technitium-familly family prepare
   unset PASSWORD
   ```

5. Read the result. A network that already has a profile keeps it, and the program says so. This is the
   case of `0.0.0.0/0` and `[::]/0` on a new Technitium: open the profile you want and choose
   *Use this profile for unknown devices*.

6. Point your HTTPS proxy to port 8080, open the page and sign in with your Technitium account.

7. Set Technitium as the DNS server of your network, usually in the DHCP settings of your router. Start
   with one device, check that it works, then extend.

### Optional: live troubleshooting

Install the **Log Exporter** app in Technitium and set `PAGE_URL`. Leave its exports disabled: the page
turns them on for the time needed.

### Preparing again

`family prepare` can be run again: it adds what is missing and **never changes** an existing profile. A
profile deleted on the page therefore comes back if it is still in `profiles.json`. The schedules of this
file are only imported on the very first start.

## Good to know

- The most precise network wins: a single address comes before the range that contains it.
- In a schedule, a ticked day is the one on which the slot **starts**. "Monday, from 22:30 to 07:00"
  covers the night from Monday to Tuesday.
- A site that is always allowed comes before lists, applications and schedules.
- A template replaces the lists and applications of a profile. Its devices, schedules and sites stay.
- The application catalog is updated every week. Sites added by hand are kept.
- If two people change the settings at the same time, the second one is told and nothing is overwritten.

### How SafeSearch works

The devices of the profile are sent to the filtered version of each search engine, such as
`forcesafesearch.google.com`. The other devices receive the normal answer.

- The first time you turn it on, the program installs Technitium's **Split Horizon** app and adds about
  200 forwarder zones, one per search engine address. This needs an account that can modify zones.
- A zone you made yourself for one of these addresses is left as is, so SafeSearch does not cover it.
- Devices follow within 5 minutes. Close and reopen the browser.
- Search engines that have no filtered version can be blocked with the *Engines without SafeSearch* list.
- To remove it completely, turn it off in every profile, then delete these zones in Technitium.

### What a DNS filter cannot do

It does not see inside pages, and has no effect on mobile data or through a VPN missing from the lists.
It complements an ad blocker such as uBlock Origin and does not replace it. It does not replace talking
with your children either.

## Privacy

`family prepare` sets Technitium as follows:

- queries are not logged;
- statistics stay in memory, for the last hour, and are no longer written to disk;
- only server errors are kept, for 7 days.

This program records neither DNS queries nor visits to its page.

Live troubleshooting is the only exception, and nothing of it is written to disk. Once someone who can
change the settings starts it, Technitium sends all its queries to this program for 5 minutes at most.
The program only keeps in memory the sites that the chosen profile would have blocked, then erases them.
People signed in to the page can see this list. At the end, the export stops and the filtering is
restored; after a crash, the program does so as soon as it restarts. The last seconds of queries may stay
in the memory of Technitium until the next session, where they are ignored, or until it restarts.

For this to remain true, do not install Technitium's *Query Logs* apps.

## Security

- The page requires a Technitium account and follows its permissions: without the right to modify DNS
  apps, it is read-only. Two-factor authentication is supported. Also restrict the page to the computers
  you administer from.
- The Technitium token stays on the server. Four failed sign-ins impose a 5-minute wait.
- Schedules use a separate account, `schedules`, which can only modify DNS apps. Its token is in
  `/data/schedules-token`, readable by the container only. To revoke it, delete this account in
  Technitium, and this file.
- Before each change, the previous settings are copied to `/data/backups` (30 copies kept).
- If this container stops, DNS and the blocks in place continue. Only the schedules freeze.
- During live troubleshooting, the devices of the profile are not filtered, except by the *Threats* list.
  Technitium then shows a group named "Live troubleshooting: …". If this container stops at that moment
  and does not restart, the filtering stays lifted: give its networks back to the profile in Technitium.

## Settings

| Variable | Default | Role |
|---|---|---|
| `TECHNITIUM_URL` | required | Address of the Technitium API |
| `PAGE_URL` | none | Address of this program as seen by Technitium, for example `http://192.168.1.11:8080`. Enables live troubleshooting |
| `PAGE_LANGUAGE` | browser | `en` or `fr` |
| `DNS_NAME` | `DNS` | Name shown on the page |
| `TECHNITIUM_USER` | `admin` | Account used by `family prepare` |
| `PROFILES_FILE` | `/config/profiles.json` | Profile file |
| `DATA_DIR` | `/data` | Persistent data |
| `TZ` | `UTC` | Time zone of the schedules, for example `Europe/Zurich` |

Coming from 0.4 or earlier? See the [changelog](CHANGELOG.md): the old names still work.

## Development

Node 24 or later runs the TypeScript of `src/` directly. The page, in `web/`, is JavaScript checked by
TypeScript. There is no build step and no run-time dependency.

```sh
npm ci
npm run check   # types and tests
docker build -t technitium-familly:test .
```

To add a language, copy `web/french.js`, translate its values and choose it in `web/language.js`. A test
checks that no French text is missing.

To publish a version, merge into `main`, then push a `vX.Y.Z` tag. GitHub Actions checks, builds for
amd64 and arm64, and publishes to `ghcr.io/newnils123/technitium-familly`.

## License

GPL-3.0 or later. See [THIRD_PARTY.md](THIRD_PARTY.md) for the projects included. This project is not
affiliated with Technitium.
