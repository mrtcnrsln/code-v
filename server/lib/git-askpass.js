#!/usr/bin/env node
// GIT_ASKPASS / SSH_ASKPASS helper. Git calls it with the prompt as argv[2];
// the answer comes from the environment of that one git process only, so
// credentials are never written to disk, to a URL or to the repo config.
const prompt = String(process.argv[2] || '');
const out = /username/i.test(prompt) ? process.env.CODEV_GIT_USERNAME : process.env.CODEV_GIT_PASSWORD;
process.stdout.write((out || '') + '\n');
