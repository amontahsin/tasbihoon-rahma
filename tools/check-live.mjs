// The app and the web version against the real Firebase project, on pretend phones in a real browser: an account on two phones, and a relative who
// joins from an invite link. It makes two made-up accounts and deletes them again at the end, also when something goes wrong.
//   npm run check:live                 (first run npm run check:firebase: it is quicker, and says what is not switched on)
//   TR_EMULATOR=1 npm run check:live   (the same on the local emulators)
import { devices } from "playwright-core";
import { open, someone, sleep } from "../tests/phones.mjs";

const H = await open({ live: !process.env.TR_EMULATOR }), me = someone("Tester"), t0 = Date.now(), phones = [];
const step = what => console.log(`✓ ${what} (${Math.round((Date.now() - t0) / 1000)} s)`);
const phone = async (name, opt) => { const p = await H.phone(name, opt); phones.push(p); return p; };
/* deletes the account in the app, as anyone would */
async function remove(P) { await P.go("account"); await P.act("ac-del-open"); await P.page.fill("#ac-delpass", me.pass); await P.act("ac-del-go"); await P.sees("Your account was deleted.", 60000); }
let there = false, guest = null, bad = null;
try {
  const A = await phone("first phone");
  await A.signUp(me); there = true; step("An account with an email");
  await A.add("Yusuf"); const code = await A.family("Test family", "Yusuf"); step("A family with an invite code");
  await A.count("Yusuf", 5); await A.tab("fam"); await A.sees("Together: 5 zikr · 1 person", 60000);
  const R = await phone("the relative's iPhone", { ...devices["iPhone 15"], at: H.web, hash: `#join=${code}` });
  await R.sees("You are invited to a family"); await R.page.fill("#fj-name", "Relative"); await R.act("fj-guest"); await R.sees("Test family", 60000); guest = R; step("A relative joins from the link with only a name");
  await R.has({ Yusuf: 0 }); await R.count("Yusuf", 2); await A.sees("Together: 7 zikr · 2 people", 60000); step("What both read arrives in the family total");
  await A.go("account"); await A.sees("Your list is saved in your account.", 60000);
  const B = await phone("second phone"); await B.signIn(me); await B.has({ Yusuf: 5 }, 60000); step("The list comes to a second phone");
  await B.count("Yusuf", 1); await B.tab("home"); await A.tab("home"); await A.has({ Yusuf: 6 }, 90000); step("A count on the second phone arrives on the first");
  await R.go("account"); await R.twice("ac-out"); await R.sees("Create account", 60000); guest = null; await A.tab("fam"); await A.sees("Members (1)", 60000); step("The relative leaves, and the guest account is gone");
  await remove(B); there = false; await A.sees("You were signed out.", 120000); step("The account is deleted, and the first phone is told");
  await sleep(1000); await A.form("in", me); await A.sees("The email or password is not right.", 30000); step("Nobody can sign in to it any more");
  if (H.errors.length) throw new Error("errors in the pages: " + H.errors.join("; "));
} catch (e) { bad = e; }
if (guest) await guest.go("account").then(() => guest.twice("ac-out")).then(() => guest.sees("Create account", 60000)).catch(() => console.log("✗ One guest account is left. Delete it in the Firebase console under Authentication, Users."));
if (there) await phone("cleaning up").then(async P => { await P.signIn(me); await remove(P); }).catch(() => console.log(`✗ The account ${me.email} is left. Delete it in the Firebase console under Authentication, Users.`));
await H.close();
console.log(bad ? `\n✗ ${String(bad.message || bad).slice(0, 900)}` : "\nEverything works on this Firebase project.");
process.exit(bad ? 1 : 0);
