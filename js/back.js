/* Android back handling — split from index.html v12.9. Load order matters: see index.html. */
window.thullaBack = function () {
  var gate = document.getElementById("sound-gate");
  // Bug 38: the sound gate has only an Allow button; consuming back
  // trapped the user in the app with no way out. Let back exit.
  if (gate && !gate.classList.contains("hidden")) return false;
  var _overlayOpen = ["profile-overlay","chat-overlay","inbox-overlay","invite-pop","howto-overlay"].some(function(id){var e=document.getElementById(id);return e&&!e.classList.contains("hidden");}) ||
    !!document.getElementById("bot-options-overlay");
  if (_overlayOpen) { window._backLeaveArmed = false; window._backLeaveArmedFor = null;
    if (window._backLeaveTimer) { clearTimeout(window._backLeaveTimer); window._backLeaveTimer = null; } }
  var prof = document.getElementById("profile-overlay");
  if (prof && !prof.classList.contains("hidden")) { if (typeof closeProfile === "function") closeProfile(); else prof.classList.add("hidden"); return true; }
  var chat = document.getElementById("chat-overlay");
  if (chat && !chat.classList.contains("hidden")) { if (typeof closeChat === "function") closeChat(); else chat.classList.add("hidden"); return true; }
  var inbox = document.getElementById("inbox-overlay");
  if (inbox && !inbox.classList.contains("hidden")) { if (typeof closeInbox === "function") closeInbox(); else inbox.classList.add("hidden"); return true; }
  var invPop = document.getElementById("invite-pop");
  if (invPop && !invPop.classList.contains("hidden")) { invPop.classList.add("hidden"); if (typeof currentInvite !== "undefined" && currentInvite) { if (typeof window.dismissInviteLocally === "function") window.dismissInviteLocally(currentInvite.id, currentInvite.expiresAt); if (window._pendingInvites) delete window._pendingInvites[currentInvite.id]; currentInvite = null; } if (typeof showNextInvite === "function") showNextInvite(); return true; }
  var howto = document.getElementById("howto-overlay");
  if (howto && !howto.classList.contains("hidden")) { howto.classList.add("hidden"); return true; }
  var bots = document.getElementById("bot-options-overlay");
  if (bots) { bots.remove(); return true; }
  var shop = document.getElementById("shop-overlay");
  if (shop && shop.style.display === "block") { shop.style.display = "none"; shop.classList.add("hidden"); return true; }
  var drawer = document.getElementById("drawer");
  if (drawer && drawer.classList.contains("open")) { if (typeof openDrawer === "function") openDrawer(false); return true; }
  var drawerOv = document.getElementById("drawer-overlay");
  if (drawerOv && drawerOv.classList.contains("open")) { drawerOv.classList.remove("open"); if (drawer) drawer.classList.remove("open"); return true; }
  var settings = document.getElementById("screen-settings");
  if (settings && !settings.classList.contains("hidden")) { document.getElementById("settings-back").click(); return true; }
  // Bug 38/48: back dismisses the update banner first instead of
  // leaving the game / exiting while it covers the top buttons.
  var upd = document.getElementById("update-banner");
  if (upd && !upd.classList.contains("hidden")) {
    var later = document.getElementById("update-later");
    if (later) later.click(); else { upd.classList.add("hidden"); document.body.classList.remove("update-open"); }
    return true;
  }
  if (typeof roomCode !== "undefined" && roomCode) {
    if (typeof room !== "undefined" && room && room.status === "playing" &&
        !(window._backLeaveArmed && window._backLeaveArmedFor === roomCode)) {
      window._backLeaveArmed = true; window._backLeaveArmedFor = roomCode;
      if (window._backLeaveTimer) clearTimeout(window._backLeaveTimer);
      window._backLeaveTimer = setTimeout(function(){ window._backLeaveArmed = false; window._backLeaveArmedFor = null; window._backLeaveTimer = null; }, 3000);
      if (typeof toast === "function") toast("Press back again to leave the game"); return true;
    }
    window._backLeaveArmed = false; window._backLeaveArmedFor = null;
    if (window._backLeaveTimer) { clearTimeout(window._backLeaveTimer); window._backLeaveTimer = null; }
    if (typeof leaveRoom === "function") leaveRoom(true); return true; }
  return false;
};
