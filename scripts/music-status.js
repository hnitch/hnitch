const hour = 3_600_000;

export function visible(status) {
  return status?.enabled !== false && !status?.autoHidden;
}

// A repeated track is not an outage. Count only failed source checks toward
// hiding, and never undo a deliberate hide when the connection recovers.
export function observeMusic(previous, result, now) {
  const prior = previous.musicStatus || {};
  const status = {enabled:prior.enabled ?? true, autoHide:prior.autoHide ?? false};
  const track = result.data;
  const at = now.toISOString();
  const confirmed = result.checkStatus === "ok" && track.title && track.source !== "unavailable";
  if (confirmed) {
    const same = track.title === previous.appleMusic?.title && track.artist === previous.appleMusic?.artist;
    status.trackSince = same && prior.trackSince || at;
  } else {
    status.outageSince = prior.outageSince || at;
  }
  status.autoHidden = Boolean(status.autoHide && now - Date.parse(status.outageSince) >= 6 * hour);
  const stale = track.source === "apple-history" && now - Date.parse(status.trackSince) >= 24 * hour;
  if (stale) track.stale = true;
  else delete track.stale;
  return status;
}

export function musicChoice(previous, choice, now) {
  const status = {...previous};
  if (choice === "auto-on" || choice === "auto-off") {
    status.autoHide = choice === "auto-on";
    status.autoHidden = status.autoHide && now - Date.parse(status.outageSince) >= 6 * hour;
  } else if (choice === "show" || choice === "hide") status.enabled = choice === "show";
  else throw Error("Invalid music preference.");
  return status;
}
