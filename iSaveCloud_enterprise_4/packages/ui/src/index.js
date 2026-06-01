"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.Badge = Badge;
exports.StatCard = StatCard;
const jsx_runtime_1 = require("react/jsx-runtime");
function Badge({ children }) { return (0, jsx_runtime_1.jsx)("span", { className: "rounded-full border px-2 py-1 text-xs", children: children }); }
function StatCard({ label, value }) { return (0, jsx_runtime_1.jsxs)("div", { className: "rounded-2xl border bg-white p-5 shadow-sm", children: [(0, jsx_runtime_1.jsx)("p", { className: "text-sm text-slate-500", children: label }), (0, jsx_runtime_1.jsx)("h3", { className: "mt-2 text-2xl font-bold", children: value })] }); }
