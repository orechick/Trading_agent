# Financial Hub Connector

A small tool for your own computer. You sign in to a site, click the balance once, and from then on the tool reads that number and sends it to the Hub.

1. Install [Node.js](https://nodejs.org) (LTS) and Chrome.
2. Unzip this folder somewhere permanent, such as Documents.
3. Mac: in Terminal, run `bash start.command` from this folder. Windows: double-click `start.bat`.
4. Paste the connection code from the Hub (Settings, Account connections).
5. Add a site, press Open, sign in, go to the balances page, press Pick number and click the balance.

What is kept where:

- Passwords you ask it to remember, and the connection code: the operating system's password store.
- Site sessions: a separate Chrome profile in `~/.financial-hub-connector`.
- What to read on each site (no passwords, no balances): `~/.financial-hub-connector/sites.json`.
- The Hub receives only balances or share counts. The code cannot read the Hub's data beyond account names.

One-time codes are always typed by you. The tool never presses buttons on a site.
