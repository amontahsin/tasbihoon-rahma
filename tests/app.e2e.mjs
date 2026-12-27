// The real app on several pretend phones, against the Firebase emulators. Run with: npm run test:app
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { devices } from "playwright-core";
import { open, online, someone, uidFor, sleep } from "./phones.mjs";

let H; before(async () => { H = await open(); }); after(async () => { if (H) await H.close(); });

describe("version 2 on several phones", { concurrency: 4, timeout: 480000 }, () => {
  it("one account on two phones: counts, edits and removals of both arrive, also after a time without internet", async () => {
    const me = someone("Amina"), A = await H.phone("one-a"), B = await H.phone("one-b");
    await A.signUp(me); await A.add("Yusuf"); await A.add("Nani", "grandmother"); await A.count("Yusuf", 5);
    await A.go("account"); await A.sees("Your list is saved in your account.", 40000);
    await B.signIn(me); await B.has({ Yusuf: 5, Nani: 0 });
    await Promise.all([A.count("Yusuf", 4), B.count("Yusuf", 3)]);                         // at the same time
    await Promise.all([A.tab("home"), B.tab("home")]); await Promise.all([A.has({ Yusuf: 12 }, 60000), B.has({ Yusuf: 12 }, 60000)]);
    await Promise.all([A.edit("Yusuf", "Yusuf Khan"), B.count("Yusuf", 2)]);               // one changes the name while the other counts
    await Promise.all([A.tab("home"), B.tab("home")]); await Promise.all([A.has({ "Yusuf Khan": 14, Yusuf: null }, 60000), B.has({ "Yusuf Khan": 14, Yusuf: null }, 60000)]);
    await A.offline(true); await A.count("Yusuf Khan", 6); await B.count("Yusuf Khan", 1); await B.remove("Nani"); await A.go("account"); await A.sees("No internet.");
    await sleep(6000); await A.offline(false); await A.tab("home"); await B.tab("home");
    await Promise.all([A.has({ "Yusuf Khan": 21, Nani: null }, 90000), B.has({ "Yusuf Khan": 21, Nani: null }, 90000)]);
    const x = await online(`users/${await uidFor(me)}/private/state`); assert.ok(x.n < 20, `${x.n} saves for this is too many`);
  });

  it("signing in on a phone that already has a list asks what to do, and asks again before anything is replaced", async () => {
    const me = someone("Bilal"), A = await H.phone("list-a"), B = await H.phone("list-b"), C = await H.phone("list-c");
    await A.signUp(me); await A.add("Yusuf"); await A.count("Yusuf", 5); await A.go("account"); await A.sees("Your list is saved in your account.", 40000);
    await B.add("Maryam", "mother"); await B.count("Maryam", 3); await B.signIn(me); await B.sees("Your account already has a list");
    await B.act("ch", "both"); await B.has({ Yusuf: 5, Maryam: 3 }); await A.has({ Yusuf: 5, Maryam: 3 }, 60000);
    await C.add("Someone else", "uncle"); await C.signIn(me); await C.sees("Your account already has a list");
    await C.act("ch", "acct"); await C.sees("Tap again. This phone's list will be replaced"); assert.ok(await C.person("Someone else"), "one tap must not replace anything");
    await C.act("ch", "acct"); await C.has({ Yusuf: 5, Maryam: 3, "Someone else": null }); await sleep(3000); assert.equal(await A.person("Someone else"), undefined);
    const D = await H.phone("list-d"); await D.add("Zahra", "aunt"); await D.count("Zahra", 1); await D.signIn(me); await D.sees("Your account already has a list");
    await D.twice("ch", "phone"); await Promise.all([A, B, C].map(P => P.tab("home"))); for (const P of [A, B, C, D]) await P.has({ Zahra: 1, Yusuf: null, Maryam: null }, 60000);
  });

  it("another account on the same phone does not get the list of the first one without asking", async () => {
    const one = someone("Hana"), two = someone("Omar"), three = someone("Sara"), A = await H.phone("same");
    await A.signUp(one); await A.add("Yusuf"); await A.count("Yusuf", 2); await A.go("account"); await A.sees("Your list is saved in your account.", 40000);
    await A.twice("ac-out"); await A.sees("Create account"); assert.equal((await A.person("Yusuf")).total, 2);
    await A.signUp(two); await A.sees("This list came from another account"); await sleep(1500);
    assert.equal(await online(`users/${await uidFor(two)}/private/state`), null, "nothing goes to the second account before the question is answered");
    await A.act("ch", "empty"); assert.ok(await A.person("Yusuf"), "one tap must not clear anything"); await A.act("ch", "empty"); await A.has({ Yusuf: null });
    await A.add("Omar's father"); await A.go("account"); await A.sees("Your list is saved in your account.", 40000); await A.twice("ac-out"); await A.sees("Create account");
    await A.signUp(three); await A.sees("This list came from another account"); await A.act("ch", "keep"); await A.has({ "Omar's father": 0 }); await A.sees("Your list is saved in your account.", 40000); await A.twice("ac-out"); await A.sees("Create account");
    await A.signIn(one); await A.sees("Your account already has a list"); await A.twice("ch", "acct"); await A.has({ Yusuf: 2, "Omar's father": null });   // the first account still has its own list
  });

  it("deleting the account on one phone: the other one is told, keeps its list, and nothing stays online", async () => {
    const me = someone("Khalid"), A = await H.phone("del-a"), B = await H.phone("del-b");
    await A.signUp(me); await A.add("Yusuf"); await A.count("Yusuf", 4); const code = await A.family("Khalid family", "Yusuf"); assert.match(code, /^\d{8}$/);
    await A.go("account"); await A.sees("Your list is saved in your account.", 40000); await B.signIn(me); await B.has({ Yusuf: 4 }); const uid = await uidFor(me);
    await A.act("ac-del-open"); await A.page.fill("#ac-delpass", "wrong-password"); await A.act("ac-del-go"); await A.sees("The email or password is not right."); assert.ok(await online(`users/${uid}/private/state`));
    await A.page.fill("#ac-delpass", me.pass); await A.act("ac-del-go"); await A.sees("Your account was deleted."); assert.equal((await A.person("Yusuf")).total, 4);
    await B.sees("You were signed out. The password was changed or the account was deleted on another phone.", 90000); assert.equal((await B.person("Yusuf")).total, 4);
    await B.count("Yusuf", 1); await sleep(8000);
    for (const path of [`users/${uid}/private/state`, `circles/${uid}_1`, `circles/${uid}_1/people/p1`, `invites/${code}`]) assert.equal(await online(path), null, path + " is still there");
    await B.form("in", me); await B.sees("The email or password is not right.");
  });

  it("an invitation: relatives join with only a name, on the iPhone and Android web version and in the app", async () => {
    const A = await H.phone("inv-a"); await A.signUp(someone("Maryam")); await A.add("Yusuf"); await A.count("Yusuf", 9); const code = await A.family("Khan family", "Yusuf");
    await A.act("fam-send"); const text = (await A.sent())[0]; assert.ok(text.includes(`https://example.org/app/#join=${code}`) && text.includes(`${code.slice(0, 4)}\u00a0${code.slice(4)}`), text);   // with an ordinary space, Arabic text shows the two halves the other way round
    const I = await H.phone("inv-iphone", { ...devices["iPhone 15"], at: H.web, hash: `#join=${code}&l=ar` });
    await I.sees("إضافة إلى الشاشة الرئيسية"); await I.act("lang", "en"); await I.sees("You are invited to a family");
    await I.act("fj-guest"); await I.sees("Type your name."); await I.page.fill("#fj-name", "Bilal"); await I.act("fj-guest"); await I.sees("Khan family"); await I.has({ Yusuf: 0 });
    assert.equal((await I.person("Yusuf")).rel, "family", "nobody is told how the person is related to someone else");
    await I.see("Yusuf"); await I.sees("Who is Yusuf to you?"); await I.act("edit-person"); await I.act("arel", "uncle"); await I.act("save-add"); assert.equal((await I.person("Yusuf")).rel, "uncle");
    await I.reload(); assert.equal(await I.page.locator("#fj-name").count(), 0, "a used invitation is not shown again"); await I.has({ Yusuf: 0 });
    const N = await H.phone("inv-android", { ...devices["Pixel 7"], at: H.web, hash: `#join=${code}` }); await N.page.fill("#fj-name", "Sara"); await N.act("fj-guest"); await N.sees("Khan family"); await N.has({ Yusuf: 0 });
    assert.ok(!N.page.url().includes("join=")); await N.page.evaluate(() => navigator.serviceWorker.ready); await N.reload();
    await N.offline(true); await N.reload(); await N.has({ Yusuf: 0 }); await N.count("Yusuf", 7); await I.count("Yusuf", 3); await N.offline(false);      // it opens without internet, and what was read then arrives
    await A.tab("fam"); await A.sees("Together: 10 zikr · 2 people", 90000); await A.sees("Members (3)"); await A.has({ Yusuf: 9 });
    const N2 = await N.ctx.newPage(); await N2.goto(H.web); await N2.waitForSelector("#app .screen *"); await N.sees("open in another window"); await N2.close();      // two windows never write over each other
    assert.deepEqual((await A.person("Yusuf")).rel, "father");
  });

  it("the web version in two windows: the older one slept and heard nothing, and still never counts twice or writes over the newer one", async () => {
    const A = await H.phone("win-1", { at: H.web }); await A.signUp(someone("Huda")); await A.add("Yusuf"); await A.family("Huda family", "Yusuf");
    await A.count("Yusuf", 5); await A.tab("fam"); await A.sees("Together: 5 zikr · 1 person", 60000); await A.go("account"); await A.sees("Your list is saved in your account.", 40000);
    await A.see("Yusuf"); await A.act("read-person"); await A.tap(3); await sleep(700); await A.asleep();      // three more are on the phone, but not sent yet
    const B = await H.phone("win-2", { at: H.web, ctx: A.ctx }); await B.has({ Yusuf: 8 }); await B.count("Yusuf", 2);
    await A.wakes(); await A.sees("open in another window");
    await B.tab("fam"); await B.sees("Together: 10 zikr · 1 person", 60000); await B.go("account"); await B.sees("Your list is saved in your account.", 60000);
    await sleep(12000); await B.has({ Yusuf: 10 }); await B.tab("fam"); await B.sees("Together: 10 zikr · 1 person", 1000);
  });

  it("the web version says so when it loaded only halfway, and an update reaches a phone only when it is complete", async () => {
    const X = await H.site(), first = await (await fetch(X.url)).text(), part = "/" + /cloud-\w+\.js/.exec(first)[0]; X.other[part] = null;      // the connection broke off in the middle of the first visit
    const Q = await H.phone("half", { at: X.url, hash: "#join=12345678" }); await Q.sees("This page did not load completely."); delete X.other[part];
    await Q.page.locator(".webaway button").click(); await Q.sees("You are invited to a family");
    const P = await H.phone("update", { at: X.url }), again = async () => { await P.reload(); await sleep(2500); await P.reload(); return P.page.evaluate(() => window.TR_VERSION + (window.TRCloud ? "" : " without accounts")); };
    await P.page.evaluate(() => navigator.serviceWorker.ready); await P.add("Yusuf"); const was = await again(), [page, sw] = await Promise.all(["index.html", "sw.js"].map(f => fetch(X.url + f).then(r => r.text())));
    const id = /name="page-id" content="(\w+)"/.exec(page)[1], next = s => s.replaceAll(id, "0".repeat(10)).replace(/tr-app-\w{10}/, "tr-app-" + "0".repeat(10)).replace(/TR_VERSION = "[^"]*"/, 'TR_VERSION = "9.9"');
    X.other["/sw.js"] = next(sw); assert.equal(await again(), was, "the server still had the old page"); X.other["/index.html"] = next(page); assert.equal(await again(), "9.9"); await P.has({ Yusuf: 0 });
  });

  it("a guest adds an email and comes back on another phone with the same place and list", async () => {
    const A = await H.phone("up-a"); await A.signUp(someone("Yasmin")); await A.add("Yusuf"); const code = await A.family("Yasmin family", "Yusuf");
    const G = await H.phone("up-g"), me = someone("Idris"); await G.join(code, "Idris"); await G.act("fj-guest"); await G.sees("Yasmin family"); await G.has({ Yusuf: 0 }); await G.count("Yusuf", 5);
    await A.tab("fam"); await A.sees("Guest"); await A.sees("Together: 5 zikr · 1 person", 60000);
    await G.go("account"); await G.page.fill("#ac-email", me.email); await G.page.fill("#ac-pass", "short"); await G.act("ga-go"); await G.sees("at least 8 characters");
    await G.page.fill("#ac-pass", me.pass); await G.act("ga-go"); await G.sees("Your list is saved in your account.", 40000);
    await A.until(async () => !(await A.text()).includes("Guest"), 20000, "the member without the word Guest", A.text);
    const G2 = await H.phone("up-g2"); await G2.signIn(me); await G2.has({ Yusuf: 5 }); await G2.tab("fam"); await G2.sees("Yasmin family"); await G2.sees("Together: 5 zikr · 1 person"); await G2.sees("Members (2)");
    // someone who signs out as a guest leaves the family
    const Q = await H.phone("up-q"); await Q.join(code, "Musa"); await Q.act("fj-guest"); await Q.sees("Yasmin family"); await A.sees("Members (3)"); await Q.go("account"); await Q.twice("ac-out"); await Q.sees("Create account"); await A.sees("Members (2)"); await Q.has({ Yusuf: 0 });
  });

  it("someone who is removed loses the family but not their own list, and the old code is dead", async () => {
    const A = await H.phone("rm-a"), B = await H.phone("rm-b"); await A.signUp(someone("Layla")); await A.add("Yusuf"); const code = await A.family("Layla family", "Yusuf");
    await B.join(code, "Tariq"); await B.act("fj-guest"); await B.sees("Layla family"); await B.has({ Yusuf: 0 }); await B.count("Yusuf", 2); await A.tab("fam"); await A.sees("Together: 2 zikr · 1 person", 60000);
    const uid = await A.page.locator('[data-act="fam-remove"]').first().getAttribute("data-arg"); await A.twice("fam-remove", uid); await A.sees("Tariq was removed. A new invite code was made.");
    await A.sees("Members (1)"); const fresh = await A.code(); assert.notEqual(fresh, code);
    await B.tab("fam"); await B.sees("Join with a code", 30000); await B.has({ Yusuf: 2 });
    await B.join(code); await B.sees("That code did not work"); await B.page.fill("#fj-code", fresh); await B.sees("Layla invited you to Layla family"); await B.act("fj-join"); await B.sees("You joined Layla family."); await A.sees("Members (2)");
    await A.sees("Together: 2 zikr · 1 person");                                              // what they read before still counts, once
  });

  it("Google's free allowance of the day is used up: nothing waits for good, nothing is lost, and the next day everything arrives once", async () => {
    const me = someone("Zaki"), A = await H.phone("quota-a"), B = await H.phone("quota-b"), C = await H.phone("quota-c"), kept = "This is kept on this phone and goes online by itself later.", no = "The online service does not answer right now. Check your internet, or try again later.";
    await A.signUp(me); await A.add("Yusuf"); const code = await A.family("Zaki family", "Yusuf"); await A.count("Yusuf", 5); await A.tab("fam"); await A.sees("Together: 5 zikr", 60000);
    await A.go("account"); await A.sees("Your list is saved in your account.", 40000); const uid = await uidFor(me), total = async () => (await online(`circles/${uid}_1/people`))[0].total;
    await A.until(async () => (await total()) === 5, 60000, "a total of 5 online", total);      // the family's number goes its own way and can arrive after the list
    // nothing can be saved online any more today
    await Promise.all([A.usedUp("Write"), B.usedUp("Write")]); await A.count("Yusuf", 3); await A.go("account"); await A.sees("Your changes are kept on this phone.", 40000);
    for (let i = 0; i < 2; i++) { await A.reload(); await A.tab("fam"); await sleep(4000); assert.match(await A.text(), /Together: 8 zikr · 1 person/, "opening the app again must not add anything"); }
    await A.tab("fam"); await A.act("fam-new-toggle"); await A.page.fill("#fm-new", "Second family"); await A.act("fam-create"); await B.join(code, "Rania"); await B.act("fj-guest");
    await B.sees("Please wait"); await Promise.all([A.sees(kept, 40000), B.sees(no, 40000)]); await B.act("fj-again"); await B.sees(no, 40000); await B.sees("Try again"); await A.sees("The code appears here as soon as it is saved online."); assert.equal(await A.page.locator(".famcode").count(), 0, "a code that does not work yet must not be shown");
    // on a new phone nothing can be read either
    await C.usedUp("Write", "Listen"); await C.signIn(me); await C.sees("Could not reach your account.", 60000); await C.tab("fam"); await C.sees(no, 30000); assert.equal(await total(), 5);
    // the next day
    await Promise.all([A, B, C].map(P => P.usedUp())); await A.go("account"); await A.sees("Your list is saved in your account.", 60000); await C.has({ Yusuf: 8 }, 60000);
    await A.tab("fam"); await A.act("fam-pick", uid + "_2"); await A.page.waitForSelector(".famcode"); await B.join(await A.code()); await B.sees("Zaki invited you to Second family", 60000); await B.act("fj-join"); await B.sees("You joined Second family.");
    await A.until(async () => (await total()) === 8, 60000, "a total of 8 online"); await sleep(12000); assert.equal(await total(), 8);
  });

  it("limits: ten codes in an hour, five families for one account", async () => {
    const A = await H.phone("lim-a"); await A.signUp(someone("Nadia"));
    for (let i = 1; i <= 5; i++) { if (i > 1) await A.act("fam-new-toggle"); else await A.tab("fam"); await A.page.fill("#fm-new", "Family " + i); await A.act("fam-create"); await A.until(async () => (await A.page.locator(".famhead h2").innerText()) === "Family " + i, 20000, "family " + i, A.text); if (i > 1) await A.until(async () => !(await A.page.locator('[data-act="fam-create"]').count()), 10000, "the form to close"); else await A.sees("Your family is ready."); }
    await A.act("fam-new-toggle"); await A.page.fill("#fm-new", "Family 6"); await A.act("fam-create"); await A.sees("You have already started 5 families");
    const B = await H.phone("lim-b"); await B.signUp(someone("Rami")); await B.tab("fam"); await B.act("fam-join-open");
    for (let i = 0; i < 10; i++) { await B.page.fill("#fj-code", "0000000" + i); await B.until(async () => !(await B.text()).includes("Please wait"), 10000, "an answer"); await B.sees("That code did not work"); }
    await B.page.fill("#fj-code", "00000099"); await B.sees("Too many codes were tried. Please wait an hour");
  });

  it("two phones with different dates: each keeps its own numbers of today, and they never save in circles", async () => {
    const me = someone("Salma"), A = await H.phone("tz-a", { timezoneId: "Pacific/Kiritimati" }), B = await H.phone("tz-b", { timezoneId: "Pacific/Pago_Pago" });      // always a different date
    await A.signUp(me); await A.add("Yusuf"); await A.count("Yusuf", 4); await A.go("account"); await A.sees("Your list is saved in your account.", 40000); await B.signIn(me); await B.has({ Yusuf: 4 });
    await B.count("Yusuf", 3); await B.tab("home"); await A.tab("home"); await Promise.all([A.has({ Yusuf: 7 }, 60000), B.has({ Yusuf: 7 }, 60000)]);
    const path = `users/${await uidFor(me)}/private/state`; await sleep(15000); const n1 = (await online(path)).n; await sleep(25000); assert.equal((await online(path)).n, n1, "saved again although nobody did anything");
    assert.notEqual((await A.list()).day, (await B.list()).day); await A.has({ Yusuf: 7 }); await B.has({ Yusuf: 7 });
  });
});

it("no errors in any of the pages", () => assert.deepEqual(H.errors, []));
