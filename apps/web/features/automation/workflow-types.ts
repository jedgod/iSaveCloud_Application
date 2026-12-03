/** Shapes shared by the Workflow Builder and the Triggers tab. The catalog itself always comes from the service. */
export type Param = {min: number; max: number; default: number; label: string};
export type Item = {id: string; label: string; hint: string; group?: string; icon?: string; params?: Record<string, Param>; permissions?: string[]; sensitive?: boolean; needs?: string[]; deviceScoped?: boolean; executable?: boolean};
export type Definition = {trigger: Step | null; conditions: Step[]; actions: Step[]; schedule?: Schedule; notifications?: {email: boolean; push: boolean}};
export type Template = {id: string; name: string; description: string; definition: Definition};
export type Catalog = {categories: string[]; triggers: Item[]; conditions: Item[]; actions: Item[]; templates: Template[]; permissions: Array<{id: string; label: string}>; maxSteps: number};
/** Optional limits on when a trigger may start the workflow. */
export type TriggerSettings = {devices?: string[]; frequency?: {mode: 'once_per'; hours: number}; window?: {from: string; to: string}};
export type Step = {type: string; params?: Record<string, number>; settings?: TriggerSettings};
export type Schedule = {mode: 'daily' | 'weekly'; time: string; weekday?: number};
export type DeviceOption = {id: string; name: string; type: string | null};

export const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const emptyDefinition = (): Definition => ({trigger: null, conditions: [], actions: [], notifications: {email: true, push: true}});
export const defaultParams = (item?: Item): Record<string, number> | undefined => (item?.params ? Object.fromEntries(Object.entries(item.params).map(([key, rule]) => [key, rule.default])) : undefined);
