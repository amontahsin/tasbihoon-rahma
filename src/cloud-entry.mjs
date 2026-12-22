// Bundled by tools/build-www.mjs into www/cloud.js for the version 2 build. The app uses window.TRCloud.
import { createCloud, newMark, LIMITS } from "./cloud.mjs";
import { createSync } from "./sync.mjs";
import { PREFS, pack, unpack, packPrefs, turnDay, turnWeek } from "./list.mjs";
import { samePerson } from "./merge.mjs";
window.TRCloud = { createCloud, createSync, newMark, PREFS, pack, unpack, packPrefs, turnDay, turnWeek, samePerson, LIMITS };
