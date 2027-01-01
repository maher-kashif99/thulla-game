/* App update notification — split from index.html v12.9. Load order matters: see index.html. */
"use strict";
/* App update notification + in-app update.
   Free: one tiny version.json fetch from GitHub Pages (no Firestore
   quota, no server). If version.json is missing (older deploy), falls
   back to reading APP_VERSION from the live index.html, throttled to
   once a day. Installed-APK users are compared against the native APK
   version (ThullaNative.appVersion), web users against APP_VERSION. */
var APK_URL = "https://github.com/maher-kashif99/thulla-game/raw/main/Thulla-Game.apk";
var LIVE_URL = "https://maher-kashif99.github.io/thulla-game/";
function nativeAppVersion() {
  try {
    if (window.ThullaNative && window.ThullaNative.appVersion)
      return String(window.ThullaNative.appVersion() || "");
  } catch (e) {}
  return "";
}
function versionNewer(a, b) { // is a > b ?  ("12.5" > "12.4")
  var pa = String(a || "").split("."), pb = String(b || "").split(".");
  for (var i = 0; i < Math.max(pa.length, pb.length); i++) {
    var x = parseInt(pa[i], 10) || 0, y = parseInt(pb[i], 10) || 0;
    if (x !== y) return x > y;
  }
  return false;
}
function myAppVersion() {
  var nat = nativeAppVersion();
  // The APK loads the live page, so APP_VERSION may already be new while
  // the installed APK is old: the older of the two is what needs updating.
  if (nat && versionNewer(window.APP_VERSION, nat)) return nat;
  return window.APP_VERSION;
}
var _latestKnownVersion = "";
function showUpdateBanner(latest) {
  _latestKnownVersion = latest;
  var nat = nativeAppVersion();
  $("update-text").textContent = "Version " + latest + " is available (you have " +
    myAppVersion() + "). " + (nat ? "Tap Update to download the new APK."
      : "Tap Update to load the new version.");
  $("update-now").textContent = nat ? "⬆️ Update APK" : "⬆️ Update";
  $("update-banner").classList.remove("hidden");
  document.body.classList.add("update-open"); // CSS pushes content below the banner (bug 48)
  if (localStorage.getItem("thulla-update-notified") !== latest) {
    localStorage.setItem("thulla-update-notified", latest);
    soundNotify();
    toast("⬆️ App update available: v" + latest);
    notify("Thulla Game", "New app update available: v" + latest + " ⬆️");
  }
}
function handleLatestVersion(latest, manual) {
  if (!latest) {
    if (manual) toast("Could not check for updates — check internet");
    return false;
  }
  // Only a successful check starts the 6h throttle (bug 37).
  localStorage.setItem("thulla-update-check-at", String(Date.now()));
  localStorage.setItem("thulla-latest-version", latest);
  if (versionNewer(latest, myAppVersion())) {
    if (manual || localStorage.getItem("thulla-update-dismissed") !== latest)
      showUpdateBanner(latest);
    else _latestKnownVersion = latest;
  } else if (manual) toast("✅ You have the latest version (v" + myAppVersion() + ")");
  return true;
}
/* Bug 37: a failed check (offline, GitHub hiccup) used to stamp the 6h
   throttle before fetching, so no retry happened for 6 hours. Now the
   stamp is written only on success and failures retry in 5 minutes. */
var _updateRetryTimer = null, _updateRetryCount = 0;
function scheduleUpdateRetry() {
  if (_updateRetryTimer || _updateRetryCount >= 12) return; // ~1h of retries, then next app open
  _updateRetryCount++;
  _updateRetryTimer = setTimeout(function () {
    _updateRetryTimer = null;
    checkForUpdate(false);
  }, 5 * 60 * 1000);
}
function fetchLatestVersion(manual) {
  var done = false;
  var fail = function () {
    if (!handleLatestVersion("", manual)) scheduleUpdateRetry();
  };
  var fallback = function () {
    if (done) return; done = true;
    // version.json not deployed yet: read APP_VERSION from live index,
    // at most once a day automatically (manual check always allowed).
    var last = Number(localStorage.getItem("thulla-update-fallback-at") || 0);
    if (!manual && Date.now() - last < 86400000) { scheduleUpdateRetry(); return; }
    fetch(LIVE_URL + "index.html?check=" + Date.now(), { cache: "no-store" })
      .then(function (r) { return r.ok ? r.text() : ""; })
      .then(function (html) {
        var m = /window\.APP_VERSION="([^"]+)"/.exec(html || "");
        if (m) localStorage.setItem("thulla-update-fallback-at", String(Date.now()));
        if (!handleLatestVersion(m ? m[1] : "", manual)) scheduleUpdateRetry();
      }).catch(fail);
  };
  try {
    fetch(LIVE_URL + "version.json?check=" + Date.now(), { cache: "no-store" })
      .then(function (r) { if (!r.ok) throw new Error("no version.json"); return r.json(); })
      .then(function (j) {
        done = true;
        if (!handleLatestVersion(j && j.version, manual)) scheduleUpdateRetry();
      })
      .catch(fallback);
  } catch (e) { fallback(); }
}
function checkForUpdate(manual) {
  if (manual) _updateRetryCount = 0;
  var last = Number(localStorage.getItem("thulla-update-check-at") || 0);
  if (!manual && Date.now() - last < 21600000) { // auto: at most every 6h after a SUCCESS
    var known = localStorage.getItem("thulla-latest-version") || "";
    if (known) handleLatestVersion(known, false);
    return;
  }
  fetchLatestVersion(manual);
}
$("update-now").onclick = function () {
  $("update-banner").classList.add("hidden");
  document.body.classList.remove("update-open");
  if (nativeAppVersion()) {
    toast("Downloading update APK… install it over the old app");
    window.location.href = APK_URL;
  } else {
    toast("Loading new version…");
    location.replace(LIVE_URL + "?v=" + (_latestKnownVersion || Date.now()));
  }
};
$("update-later").onclick = function () {
  $("update-banner").classList.add("hidden");
  document.body.classList.remove("update-open");
  if (_latestKnownVersion)
    localStorage.setItem("thulla-update-dismissed", _latestKnownVersion);
};
var _menuCheckUpdate = $("menu-check-update");
if (_menuCheckUpdate) _menuCheckUpdate.onclick = function () {
  openDrawer(false); toast("Checking for updates…"); checkForUpdate(true);
};
setTimeout(function () { checkForUpdate(false); }, 3000);
var _menuMessages = $("menu-messages");
if (_menuMessages) _menuMessages.onclick = function () { openDrawer(false); openInbox(); };
document.addEventListener("keydown", function (e) {
  if (e.key !== "Escape") return;
  if (!$("profile-overlay").classList.contains("hidden")) closeProfile();
  else if (!$("chat-overlay").classList.contains("hidden")) closeChat();
  else if (!$("inbox-overlay").classList.contains("hidden")) closeInbox();
});

