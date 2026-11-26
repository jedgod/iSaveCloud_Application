import React from "react";
import {AppBottomNavigation, type AppTab} from "../navigation/AppBottomNavigation";

export type DevicesTab = AppTab;

type Props = {
  activeTab: DevicesTab;
  onChange: (tab: DevicesTab) => void;
};

/** The same bar as every other screen (see components/navigation/AppBottomNavigation). */
export function DevicesBottomNavigation({activeTab, onChange}: Props) {
  return <AppBottomNavigation activeTab={activeTab} onChange={onChange} />;
}
