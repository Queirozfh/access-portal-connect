// Stroke icons shared by the financial header, menu and dashboard.
const financePaths = {
  home: "M3 10 12 3l9 7v10h-6v-6H9v6H3Z",
  movements: "M3 7h17l-4-4m5 14H4l4 4",
  cards: "M4 4h16q2 0 2 2v12q0 2-2 2H4q-2 0-2-2V6q0-2 2-2Zm-2 5h20M6 15h4",
  assets: "m3 17 6-6 4 4 8-10m-7 0h7v7M3 21h18",
  reports: "M4 3v18h17M9 16v-5m5 5V5m5 11V8",
  settings: "M3 6h4m4 0h10M3 18h10m4 0h4M9 8a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm6 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z",
  admin: "m12 2 8 3v6q0 7-8 11-8-4-8-11V5ZM8 11l3 3 5-5",
  tutorial: "M22 12a10 10 0 1 0-20 0 10 10 0 1 0 20 0ZM9 9a3 3 0 1 1 4 3q-1 .5-1 2m0 3h.01",
  name: "M3 21l1-5L17 3a2 2 0 0 1 3 0l1 1a2 2 0 0 1 0 3L8 20ZM15 5l4 4",
  pass: "M12 8a5 5 0 1 0 10 0 5 5 0 1 0-10 0Zm1 4L3 22m3-3-3-3m6 0-2-2",
  theme: "M21 14A9 9 0 0 1 10 3a9 9 0 1 0 11 11Z",
  out: "M10 3H4v18h6m6-14 5 5-5 5M9 12h12",
  hub: "M20 12H4m7 7-7-7 7-7",
  business: "M3 21h18M5 21V3h10v18M15 9h4v12M9 7h2m-2 4h2m-2 4h2",
  plan: "M3 8l5-5h8l5 5-9 13ZM3 8h18",
  lock: "M5 10h14v11H5ZM8 10V7a4 4 0 1 1 8 0v3m-4 5v2",
  unlock: "M5 10h14v11H5ZM8 10V7a4 4 0 1 1 8 0m-4 8v2",
  eye: "M2 12q10-15 20 0-10 15-20 0Zm7 0a3 3 0 1 0 6 0 3 3 0 0 0-6 0Z",
  hidden: "M3 3l18 18M9 5q7-2 13 7l-3 4m-3 2Q8 22 2 12l3-4m4 2a3 3 0 0 0 5 4",
  search: "M17 10a7 7 0 1 0-14 0 7 7 0 1 0 14 0Zm-2 5 6 6",
  more: "M3 6h18M3 12h18M3 18h18",
  add: "M12 4v16M4 12h16",
  up: "M5 12l7-7 7 7m-7-7v15",
  down: "M5 12l7 7 7-7m-7 7V4",
  clock: "M22 12a10 10 0 1 0-20 0 10 10 0 1 0 20 0ZM12 6v6l4 2",
  alert: "M12 3 2 21h20ZM12 10v4m0 3h.01",
};
function financeIcon(key) {
  return `<svg class="finance-icon" aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${financePaths[key]}"/></svg>`;
}
