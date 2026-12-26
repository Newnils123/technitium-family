# Changelog

## 0.5.0

- SafeSearch: one switch per profile, for Google, Bing, DuckDuckGo, Brave, Ecosia, Qwant and Pixabay.
- The page exists in English and French. It follows the browser, or the `PAGE_LANGUAGE` variable.
- The code, configuration and documentation are now in English.
- The project is now called Technitium Familly. The image is `ghcr.io/newnils123/technitium-familly`.

**Coming from 0.4:** nothing to do. Data files are converted on the first start, and the old variables,
commands, `profils.json` file and `/configuration` folder still work. Back up `/data` first: 0.4 cannot
read the converted files. Everyone has to sign in again once.

| Before | Now |
|---|---|
| `ADRESSE_PAGE`, `NOM_DNS`, `UTILISATEUR_TECHNITIUM` | `PAGE_URL`, `DNS_NAME`, `TECHNITIUM_USER` |
| `PROFILS`, `DONNEES` | `PROFILES_FILE`, `DATA_DIR` |
| `famille demarrer`, `preparer`, `sante` | `family start`, `prepare`, `health` |
| `/configuration/profils.json` | `/config/profiles.json` |

## 0.4.0

- Live troubleshooting lifts the filtering of the profile for 5 minutes and shows everything it would
  have blocked, including sites requested after a redirect. The *Threats* list stays active.
- DNS aliases are followed, as Technitium does.

## 0.3.0

- New "A site does not work?" tab: the rule that blocks a site, and a button to allow it.
- Live troubleshooting: the sites refused to the devices of a profile for 5 minutes, without recording
  anything. Optional: needs the *Log Exporter* app and the address of the page.

## 0.2.1

- PlayStation, Valorant, Messenger and Blizzard were missing from the page.

## 0.2.0

- One page for profiles, applications, schedules, lists and sites, on port 8080 only.
- One program without dependencies: technitium-console, Technitium DNS Companion and nginx are removed.
- Five starting templates: Essential, Standard, Family, Strict, TV and devices.
- New lists: French ads, dating, piracy, telemetry of common brands.
- Names for devices, personal groups of sites, personal lists.
- Application catalog updated every week.
- Copy of the previous settings before each change.

**Coming from 0.1.0:** groups and schedules created in the old Companion are not imported; the profiles of
Technitium stay in place. Port 3000 disappears. Once the page is checked, `companion.sqlite*`, `cache` and
`dns-filtering-snapshots` can be deleted from `/data`.

## 0.1.0

- Single image: technitium-console 1.4.8 and Technitium DNS Companion 1.13.0.
- Repeatable preparation of profiles, applications and schedules.
- Limited account for the schedules.
- No query history.
