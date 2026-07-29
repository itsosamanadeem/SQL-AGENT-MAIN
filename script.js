"use strict";

const state = {
  activeChatId: null,
  chats: [],
  messages: [],
  isWaiting: false,
};

const apiBasePath = getApiBasePath();

const elements = {
  body: document.body,
  sidebar: document.querySelector("#sidebar"),
  backdrop: document.querySelector("#backdrop"),
  menuButton: document.querySelector("#menu-button"),
  newChatButton: document.querySelector("#new-chat-button"),
  historyList: document.querySelector("#history-list"),
  messages: document.querySelector("#messages"),
  emptyState: document.querySelector("#empty-state"),
  promptGrid: document.querySelector("#prompt-grid"),
  composer: document.querySelector("#composer"),
  input: document.querySelector("#composer-input"),
  sendButton: document.querySelector("#send-button"),
  themeToggle: document.querySelector("#theme-toggle"),
  chatTitle: document.querySelector("#chat-title"),
  template: document.querySelector("#message-template"),
};

const shortcuts = {
  focusComposer: "/",
  newChat: "n",
  toggleTheme: "d",
};

document.addEventListener("DOMContentLoaded", init);

function init() {
  applySavedTheme();
  bindEvents();
  resizeComposer();
  loadChats();
}

function bindEvents() {
  elements.composer.addEventListener("submit", handleSubmit);
  elements.input.addEventListener("input", () => {
    resizeComposer();
    updateSendState();
  });
  elements.input.addEventListener("keydown", handleComposerKeydown);
  elements.newChatButton.addEventListener("click", startNewChat);
  elements.themeToggle.addEventListener("click", toggleTheme);
  elements.menuButton.addEventListener("click", openSidebar);
  elements.backdrop.addEventListener("click", closeSidebar);
  elements.promptGrid.addEventListener("click", handlePromptClick);
  document.addEventListener("keydown", handleGlobalShortcuts);
}

async function loadChats() {
  renderHistorySkeleton();
  try {
    const data = await requestJSON(apiPath("/api/chats"));
    state.chats = Array.isArray(data.chats) ? data.chats : [];
    renderHistory();
  } catch (error) {
    renderHistoryError(error);
  }
}

async function loadChat(chatId) {
  if (!chatId || state.isWaiting) return;

  try {
    const data = await requestJSON(apiPath(`/api/chats/${encodeURIComponent(chatId)}`));
    state.activeChatId = data.chat?.id ?? chatId;
    state.messages = Array.isArray(data.messages) ? data.messages : [];
    updateChatTitle(data.chat?.title ?? "New chat");
    renderHistory();
    renderConversation(state.messages);
    closeSidebar();
  } catch (error) {
    showToast(error.message || "Could not load that chat.");
  }
}

function startNewChat() {
  if (state.isWaiting) return;

  state.activeChatId = null;
  state.messages = [];
  updateChatTitle("New chat");
  renderHistory();
  renderConversation([]);
  elements.input.focus();
  closeSidebar();
}

async function handleSubmit(event) {
  event.preventDefault();
  const message = elements.input.value.trim();
  if (!message || state.isWaiting) return;

  elements.input.value = "";
  resizeComposer();
  updateSendState();

  const userMessage = createLocalMessage("user", message);
  state.messages.push(userMessage);
  renderMessage(userMessage);
  setEmptyVisible(false);
  scrollToBottom();

  setWaiting(true);
  const typingNode = renderTypingIndicator();

  try {
    const response = await sendMessage(message);
    typingNode.remove();

    const chat = response.chat;
    if (chat?.id) {
      state.activeChatId = chat.id;
      updateChatTitle(chat.title || message);
    }

    const assistantText = normalizeAssistantAnswer(response);
    const assistantMessage = createLocalMessage("assistant", assistantText);
    state.messages.push(assistantMessage);
    await streamAssistantMessage(assistantMessage);
    await loadChats();
  } catch (error) {
    typingNode.remove();
    const errorMessage = createLocalMessage(
      "assistant",
      `I could not complete that request.\n\n\`${error.message || "Unknown error"}\``
    );
    state.messages.push(errorMessage);
    renderMessage(errorMessage);
    scrollToBottom();
  } finally {
    setWaiting(false);
    elements.input.focus();
  }
}

async function sendMessage(message) {
  return requestJSON(apiPath("/api/chat"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      question: message,
      chat_id: state.activeChatId,
    }),
  });
}

function getApiBasePath() {
  const firstPathSegment = window.location.pathname.split("/").filter(Boolean)[0];
  return firstPathSegment === "query-bot" ? "/query-bot" : "";
}

function apiPath(path) {
  return `${apiBasePath}${path}`;
}

async function requestJSON(url, options = {}) {
  const response = await fetch(url, options);
  const contentType = response.headers.get("content-type") || "";
  const payload = contentType.includes("application/json")
    ? await response.json()
    : await response.text();

  if (!response.ok) {
    const detail = typeof payload === "object" ? payload.detail : payload;
    throw new Error(detail || `Request failed with status ${response.status}`);
  }

  return payload;
}

function normalizeAssistantAnswer(response) {
  if (typeof response.answer === "string") return response.answer;
  const assistantMessage = response.messages?.findLast?.((message) => message.role === "assistant");
  if (assistantMessage?.content) return assistantMessage.content;
  return "The backend returned an empty answer.";
}

function createLocalMessage(role, content) {
  return {
    id: `${role}-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    role,
    content,
    created_at: new Date().toISOString(),
  };
}

function renderConversation(messages) {
  elements.messages.innerHTML = "";
  elements.messages.append(elements.emptyState);
  setEmptyVisible(messages.length === 0);
  messages.forEach(renderMessage);
  scrollToBottom(false);
}

function renderMessage(message) {
  const node = elements.template.content.firstElementChild.cloneNode(true);
  node.classList.add(message.role === "user" ? "is-user" : "is-assistant");
  node.dataset.messageId = message.id;

  const avatar = node.querySelector(".avatar");
  avatar.textContent = message.role === "user" ? "You" : "AI";

  const bubble = node.querySelector(".message__bubble");
  bubble.innerHTML = renderMarkdown(message.content);

  const actions = node.querySelector(".message__actions");
  if (message.role === "assistant") {
    const copyButton = createButton("Copy message", "message-copy");
    copyButton.addEventListener("click", () => copyText(message.content, "Assistant message copied"));
    actions.append(copyButton);
  }

  elements.messages.append(node);
  enhanceCodeBlocks(node);
  return node;
}

async function streamAssistantMessage(message) {
  const node = elements.template.content.firstElementChild.cloneNode(true);
  node.classList.add("is-assistant");
  node.dataset.messageId = message.id;
  node.querySelector(".avatar").textContent = "AI";
  elements.messages.append(node);

  const bubble = node.querySelector(".message__bubble");
  const actions = node.querySelector(".message__actions");
  const copyButton = createButton("Copy message", "message-copy");
  copyButton.addEventListener("click", () => copyText(message.content, "Assistant message copied"));
  actions.append(copyButton);

  const chunks = chunkText(message.content);
  let visible = "";
  for (const chunk of chunks) {
    visible += chunk;
    bubble.innerHTML = renderMarkdown(visible);
    enhanceCodeBlocks(node);
    scrollToBottom();
    await wait(12);
  }
}

function renderTypingIndicator() {
  const message = createLocalMessage("assistant", "");
  const node = elements.template.content.firstElementChild.cloneNode(true);
  node.classList.add("is-assistant");
  node.dataset.messageId = message.id;
  node.querySelector(".avatar").textContent = "AI";
  node.querySelector(".message__bubble").innerHTML =
    '<div class="typing" aria-label="AI is typing"><span></span><span></span><span></span></div>';
  elements.messages.append(node);
  scrollToBottom();
  return node;
}

function renderHistory() {
  elements.historyList.innerHTML = "";

  if (!state.chats.length) {
    const empty = document.createElement("div");
    empty.className = "history-empty";
    empty.textContent = "Your future conversations will appear here.";
    elements.historyList.append(empty);
    return;
  }

  state.chats.forEach((chat) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "history-item";
    button.classList.toggle("is-active", chat.id === state.activeChatId);
    button.innerHTML = `
      <strong>${escapeHTML(chat.title || "New chat")}</strong>
      <span>${escapeHTML(chat.preview || "No messages yet")}</span>
    `;
    button.addEventListener("click", () => loadChat(chat.id));
    elements.historyList.append(button);
  });
}

function renderHistorySkeleton() {
  elements.historyList.innerHTML = `
    <div class="history-skeleton"></div>
    <div class="history-skeleton"></div>
    <div class="history-skeleton"></div>
  `;
}

function renderHistoryError(error) {
  elements.historyList.innerHTML = "";
  const node = document.createElement("div");
  node.className = "history-empty";
  node.textContent = error.message || "Chat history is unavailable.";
  elements.historyList.append(node);
}

function renderMarkdown(markdown) {
  const normalized = String(markdown || "").replace(/\r\n/g, "\n");
  const blocks = normalized.split(/(```[\s\S]*?```)/g);

  return blocks
    .map((block) => {
      if (block.startsWith("```")) return renderCodeBlock(block);
      return renderTextBlocks(block);
    })
    .join("");
}

function renderCodeBlock(block) {
  const match = block.match(/^```([a-zA-Z0-9_-]+)?\n?([\s\S]*?)```$/);
  const language = match?.[1] || "text";
  const code = match?.[2] || "";
  return `
    <div class="code-block" data-code="${encodeURIComponent(code)}">
      <div class="code-header">
        <span>${escapeHTML(language)}</span>
        <button class="copy-button" type="button">Copy code</button>
      </div>
      <pre><code>${highlightCode(code, language)}</code></pre>
    </div>
  `;
}

function renderTextBlocks(text) {
  const lines = text.split("\n");
  const html = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];

    if (!line.trim()) {
      index += 1;
      continue;
    }

    if (isTableStart(lines, index)) {
      const tableLines = [];
      while (index < lines.length && lines[index].includes("|")) {
        tableLines.push(lines[index]);
        index += 1;
      }
      html.push(renderTable(tableLines));
      continue;
    }

    if (/^\s*[-*]\s+/.test(line)) {
      const items = [];
      while (index < lines.length && /^\s*[-*]\s+/.test(lines[index])) {
        items.push(lines[index].replace(/^\s*[-*]\s+/, ""));
        index += 1;
      }
      html.push(`<ul>${items.map((item) => `<li>${renderInline(item)}</li>`).join("")}</ul>`);
      continue;
    }

    if (/^\s*\d+\.\s+/.test(line)) {
      const items = [];
      while (index < lines.length && /^\s*\d+\.\s+/.test(lines[index])) {
        items.push(lines[index].replace(/^\s*\d+\.\s+/, ""));
        index += 1;
      }
      html.push(`<ol>${items.map((item) => `<li>${renderInline(item)}</li>`).join("")}</ol>`);
      continue;
    }

    if (/^#{1,3}\s+/.test(line)) {
      const level = line.match(/^#{1,3}/)[0].length + 2;
      html.push(`<h${level}>${renderInline(line.replace(/^#{1,3}\s+/, ""))}</h${level}>`);
      index += 1;
      continue;
    }

    const paragraph = [];
    while (
      index < lines.length &&
      lines[index].trim() &&
      !isTableStart(lines, index) &&
      !/^\s*[-*]\s+/.test(lines[index]) &&
      !/^\s*\d+\.\s+/.test(lines[index]) &&
      !/^#{1,3}\s+/.test(lines[index])
    ) {
      paragraph.push(lines[index]);
      index += 1;
    }
    html.push(`<p>${renderInline(paragraph.join(" "))}</p>`);
  }

  return html.join("");
}

function renderInline(value) {
  let output = escapeHTML(value);
  output = output.replace(/`([^`]+)`/g, "<code>$1</code>");
  output = output.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  output = output.replace(/\*([^*]+)\*/g, "<em>$1</em>");
  output = output.replace(
    /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g,
    '<a href="$2" target="_blank" rel="noreferrer">$1</a>'
  );
  return output;
}

function isTableStart(lines, index) {
  return Boolean(
    lines[index]?.includes("|") &&
      lines[index + 1] &&
      /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(lines[index + 1])
  );
}

function renderTable(lines) {
  const rows = lines
    .filter((line, index) => index !== 1)
    .map((line) =>
      line
        .trim()
        .replace(/^\||\|$/g, "")
        .split("|")
        .map((cell) => cell.trim())
    );

  const [head = [], ...body] = rows;
  return `
    <div class="table-wrap">
      <table>
        <thead><tr>${head.map((cell) => `<th>${renderInline(cell)}</th>`).join("")}</tr></thead>
        <tbody>
          ${body
            .map((row) => `<tr>${row.map((cell) => `<td>${renderInline(cell)}</td>`).join("")}</tr>`)
            .join("")}
        </tbody>
      </table>
    </div>
  `;
}

function highlightCode(code, language) {
  const escaped = escapeHTML(code);
  if (!["js", "javascript", "ts", "typescript", "python", "sql", "json"].includes(language.toLowerCase())) {
    return escaped;
  }

  return escaped
    .replace(/(&quot;.*?&quot;|'.*?')/g, '<span class="token string">$1</span>')
    .replace(/\b(SELECT|FROM|WHERE|JOIN|LEFT|RIGHT|INNER|GROUP|ORDER|BY|LIMIT|INSERT|UPDATE|DELETE|CREATE|TABLE|AND|OR|AS)\b/gi, '<span class="token keyword">$1</span>')
    .replace(/\b(async|await|const|let|var|function|return|if|else|for|while|class|try|catch|import|from|def|with)\b/g, '<span class="token keyword">$1</span>')
    .replace(/\b(\d+(?:\.\d+)?)\b/g, '<span class="token number">$1</span>')
    .replace(/(#.*$|\/\/.*$)/gm, '<span class="token comment">$1</span>');
}

function enhanceCodeBlocks(scope) {
  scope.querySelectorAll(".code-block").forEach((block) => {
    const button = block.querySelector(".copy-button");
    if (!button || button.dataset.bound) return;
    button.dataset.bound = "true";
    button.addEventListener("click", () => {
      copyText(decodeURIComponent(block.dataset.code || ""), "Code copied");
    });
  });
}

function handleComposerKeydown(event) {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    elements.composer.requestSubmit();
  }
}

function handleGlobalShortcuts(event) {
  const target = event.target;
  const isTyping = target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement;

  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === shortcuts.newChat) {
    event.preventDefault();
    startNewChat();
    return;
  }

  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === shortcuts.toggleTheme) {
    event.preventDefault();
    toggleTheme();
    return;
  }

  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    openSidebar();
    return;
  }

  if (!isTyping && event.key === shortcuts.focusComposer) {
    event.preventDefault();
    elements.input.focus();
  }

  if (event.key === "Escape") {
    closeSidebar();
  }
}

function handlePromptClick(event) {
  const button = event.target.closest("button");
  if (!button) return;
  elements.input.value = button.textContent.trim();
  resizeComposer();
  updateSendState();
  elements.input.focus();
}

function resizeComposer() {
  elements.input.style.height = "auto";
  elements.input.style.height = `${Math.min(elements.input.scrollHeight, 180)}px`;
}

function updateSendState() {
  elements.sendButton.disabled = state.isWaiting || !elements.input.value.trim();
}

function setWaiting(isWaiting) {
  state.isWaiting = isWaiting;
  elements.input.disabled = isWaiting;
  elements.sendButton.disabled = isWaiting || !elements.input.value.trim();
  elements.sendButton.classList.toggle("is-loading", isWaiting);
}

function setEmptyVisible(isVisible) {
  elements.emptyState.hidden = !isVisible;
}

function updateChatTitle(title) {
  elements.chatTitle.textContent = title || "New chat";
}

function scrollToBottom(smooth = true) {
  elements.messages.scrollTo({
    top: elements.messages.scrollHeight,
    behavior: smooth ? "smooth" : "auto",
  });
}

function openSidebar() {
  elements.sidebar.classList.add("is-open");
  elements.backdrop.hidden = false;
}

function closeSidebar() {
  elements.sidebar.classList.remove("is-open");
  elements.backdrop.hidden = true;
}

function toggleTheme() {
  const current = document.documentElement.dataset.theme;
  const next = current === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  localStorage.setItem("chat-theme", next);
}

function applySavedTheme() {
  const saved = localStorage.getItem("chat-theme");
  if (saved) {
    document.documentElement.dataset.theme = saved;
    return;
  }
  const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.dataset.theme = prefersDark ? "dark" : "light";
}

async function copyText(text, label) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(label);
  } catch {
    showToast("Copy failed");
  }
}

function showToast(message) {
  const oldToast = document.querySelector(".toast");
  oldToast?.remove();

  const toast = document.createElement("div");
  toast.className = "toast";
  toast.textContent = message;
  document.body.append(toast);
  window.setTimeout(() => toast.remove(), 2200);
}

function createButton(label, className) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.textContent = label;
  return button;
}

function chunkText(text) {
  const words = String(text || "").split(/(\s+)/);
  const chunks = [];
  for (let index = 0; index < words.length; index += 3) {
    chunks.push(words.slice(index, index + 3).join(""));
  }
  return chunks.length ? chunks : [""];
}

function wait(ms) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function escapeHTML(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}
