# Third-party software and data

The published image contains:

| Project | License | Role |
|---|---|---|
| [Node.js](https://nodejs.org), official Alpine image | MIT | Runs the program |
| [Atkinson Hyperlegible Next](https://github.com/googlefonts/atkinson-hyperlegible-next) | OFL-1.1, see `web/font-LICENSE.txt` | Font of the page |

`config/safe-search.json` lists search engine addresses taken from the
[AdGuard Hostlists Registry](https://github.com/AdguardTeam/HostlistsRegistry).

Downloaded at run time, not included: the [HaGeZi](https://github.com/hagezi/dns-blocklists),
[OISD](https://oisd.nl), [Liste FR](https://github.com/easylist/listefr) and
[ShadowWhisperer](https://github.com/ShadowWhisperer/BlockLists) lists, and the
[AdGuard service catalog](https://github.com/AdguardTeam/HostlistsRegistry).

This project is affiliated neither with Technitium nor with the projects above.
