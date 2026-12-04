import React from "react";
import {AppBottomNavigation, type AppTab} from "../navigation/AppBottomNavigation";

export type RecoveryTab = AppTab;

type Props = {
  activeTab: RecoveryTab;
  onChange: (tab: RecoveryTab) => void;
};

/** The same bar as every other screen (see components/navigation/AppBottomNavigation). */
export function RecoveryBottomNavigation({activeTab, onChange}: Props) {
  return <AppBottomNavigation activeTab={activeTab} onChange={onChange} />;
}
