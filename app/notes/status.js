// Labels and badge colours for the state of an uploaded note (note_sources.status).
export const STATUS_LABEL = {
  pending: "Waiting",
  processing: "Reading",
  done: "Added",
  duplicate: "Nothing new",
  failed: "Failed",
};

export const STATUS_BADGE = {
  pending: "badge-amber",
  processing: "badge-amber",
  done: "badge-green",
  duplicate: "badge-grey",
  failed: "badge-grey",
};

export function isBusy(status) {
  return status === "pending" || status === "processing";
}
