const $ = (id) => document.getElementById(id);
const send = (msg) => chrome.runtime.sendMessage(msg);

async function show() {
  const s = await send({ type: "state" });
  const todo = s.todo || [];
  $("error").textContent = [s.error, s.listError, s.queue?.length ? `${s.queue.length} waiting to upload.` : ""].filter(Boolean).join(" ");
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

$("sql").onclick = () => $("sql").select();
show();
