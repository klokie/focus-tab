// YouTube addresses, and the message protocol of YouTube's embedded player.

const VIDEO = /^[\w-]{11}$/;
const LIST = /^(PL|UU|OL|FL)[\w-]+$/; // Mixes ("RD…") cannot be embedded.

// Returns { video, list } from a watch, share, live or playlist link, or null.
export function parseYouTube(raw) {
  let url;
  try {
    const text = raw.trim();
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^(www|m|music)\./, "");
  const path = url.pathname.split("/").filter(Boolean);
  let id = "";
  if (host === "youtu.be") id = path[0];
  else if (host !== "youtube.com") return null;
  else if (["live", "embed", "shorts"].includes(path[0])) id = path[1];
  else id = url.searchParams.get("v");
  const list = url.searchParams.get("list");
  const found = {
    video: VIDEO.test(id ?? "") ? id : "",
    list: LIST.test(list ?? "") ? list : "",
  };
  return found.video || found.list ? found : null;
}

export function embedUrl({ video, list }, origin) {
  const query = new URLSearchParams({
    autoplay: 1,
    loop: 1,
    playsinline: 1,
    enablejsapi: 1,
    origin,
  });
  if (list) {
    query.set("listType", "playlist");
    query.set("list", list);
  } else {
    query.set("playlist", video); // YouTube only loops a video that is in a list.
  }
  return `https://www.youtube.com/embed/${video || "videoseries"}?${query}`;
}

// YouTube refuses to play for a page that does not say who it is, and Chrome
// sends no Referer from extensions. This adds one, for this extension's own
// player only, in the form YouTube asks apps to use.
export async function identifyToYouTube() {
  const { id } = chrome.runtime;
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [1],
    addRules: [
      {
        id: 1,
        condition: {
          initiatorDomains: [id],
          requestDomains: ["www.youtube.com"],
          resourceTypes: ["sub_frame"],
        },
        action: {
          type: "modifyHeaders",
          requestHeaders: [
            {
              header: "Referer",
              operation: "set",
              value: `https://focus-tab.${id}`,
            },
          ],
        },
      },
    ],
  });
}
