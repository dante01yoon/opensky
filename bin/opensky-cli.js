#!/usr/bin/env node
const { setDefaultAutoSelectFamilyAttemptTimeout } = require("node:net");
const { trustSystem } = require("../app/certificates");
const { main } = require("../app/headless/cli");

// Match the desktop app's network setup before any provider connects.
setDefaultAutoSelectFamilyAttemptTimeout(1000);
trustSystem();

// Exit explicitly: a provider process or socket may outlive the last request.
main().then((code) => process.stdout.write("", () => process.exit(code)));
