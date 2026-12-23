const $ = (id) => document.getElementById(id);
const send = (msg) => chrome.runtime.sendMessage(msg);

async function show() {
  const s = await send({ type: "state" });
  const todo = s.todo || [];
  $("error").textContent = [s.error, s.listError, s.queue?.length ? `${s.queue.length} waiting to upload.` : ""].filter(Boolean).join(" ");
  $("last").textContent = s.last ? `Last saved: ${s.last.slug}, ${s.last.rating ?? "no rating yet"}` : "";
  $("sql").value = s.setup || "";
  if (/Unknown key/.test(s.error || "")) $("setup").open = true;
  $("next").hidden = !todo.length;
  $("next").href = todo[0]?.url || "";
  $("next").textContent = `Open next film (${todo.length} left)`;
  $("list").replaceChildren(...todo.map((f) => {
    const li = document.createElement("li");
    const a = Object.assign(document.createElement("a"), { href: f.url, target: "_blank", textContent: f.year ? `${f.title} (${f.year})` : f.title });
    const skip = Object.assign(document.createElement("button"), { textContent: "skip", title: "Hide for a week" });
    skip.onclick = async () => { await send({ type: "skip", film: f }); show(); };
    li.append(a, " ", skip);
    return li;
  }));
  if (!todo.length) $("list").textContent = "Nothing to look up.";
}

// Next film in the tab you're on if it's a Letterboxd film page, otherwise in a new one.
$("next").onclick = async (e) => {
  e.preventDefault();
  const url = $("next").href;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const film = await chrome.tabs.sendMessage(tab.id, "film?").catch(() => false);
  await (film ? chrome.tabs.update(tab.id, { url }) : chrome.tabs.create({ url }));
  window.close();
};
$("sql").onclick = () => $("sql").select();
show();
