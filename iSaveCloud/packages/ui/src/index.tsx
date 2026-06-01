import React from "react";
export function Badge({ children }: { children: React.ReactNode }) {
  return <span style={{ border: "1px solid #d1d5db", borderRadius: 999, padding: "4px 10px" }}>{children}</span>;
}
