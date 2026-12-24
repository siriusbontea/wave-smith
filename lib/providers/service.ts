/**
 * lib/providers/service.ts — which lyric service is chosen and how it is set up.
 *
 * The choice, the model names and the custom address are ordinary settings.
 * Keys are not (lib/providers/keys.ts). Nothing here contacts a service.
 */
import { deleteSetting, getSetting, setSetting } from "@/lib/settings/queries";
import { checkServiceAddress } from "./address";
import { isServiceId, LYRIC_SERVICES, SERVICE_IDS, type ServiceId } from "./catalog";
import { clearServiceKey, describeServiceKey, readServiceKey, type ServiceKeyDetails } from "./keys";

/** All of this module's settings start with this. A phone is not sent them. */
export const SERVICE_SETTING_PREFIX = "lyric_service";
const CHOICE = SERVICE_SETTING_PREFIX;
const ADDRESS = `${SERVICE_SETTING_PREFIX}_address`;
const modelSetting = (id: ServiceId) => `${SERVICE_SETTING_PREFIX}_model_${id}`;

export function getService(): ServiceId | null {
  const stored = getSetting(CHOICE);
  return isServiceId(stored) ? stored : null;
}

export function setService(id: ServiceId): void {
  setSetting(CHOICE, id);
}

export function getServiceModel(id: ServiceId): string {
  return getSetting(modelSetting(id)) || LYRIC_SERVICES[id].defaultModel;
}

/** An empty name goes back to the suggested model. */
export function setServiceModel(id: ServiceId, model: string): void {
  if (model && model !== LYRIC_SERVICES[id].defaultModel) setSetting(modelSetting(id), model);
  else deleteSetting(modelSetting(id));
}

export function getCustomAddress(): string {
  return getSetting(ADDRESS) ?? "";
}

/**
 * `address` has been through checkServiceAddress, or is empty. A saved key
 * belongs to the server it was entered for, so moving to another server
 * removes it first. Returns whether a key was removed.
 */
export function setCustomAddress(address: string): boolean {
  const before = getCustomAddress();
  const moved = before !== "" && (address === "" || new URL(before).origin !== new URL(address).origin);
  let removed = false;
  if (moved) {
    removed = describeServiceKey("custom").saved !== null;
    clearServiceKey("custom");
  }
  if (address) setSetting(ADDRESS, address);
  else deleteSetting(ADDRESS);
  return removed;
}

export interface ReadyService {
  id: ServiceId;
  baseUrl: string;
  model: string;
  key: string | null;
}

/** Everything a request needs, or the one thing that is missing, in plain words. */
export function resolveService(): { ready: ReadyService } | { missing: string } {
  const id = getService();
  if (!id) return { missing: "Another service is on, but none is chosen in Settings." };
  const info = LYRIC_SERVICES[id];
  let baseUrl = info.baseUrl;
  if (id === "custom") {
    const address = getCustomAddress();
    if (!address) return { missing: "Your custom service has no address yet." };
    // Checked again here: the ports Wavesmith uses may have changed since it was saved.
    const check = checkServiceAddress(address);
    if (!check.ok) return { missing: `Your custom service can't be used. ${check.reason}` };
    baseUrl = check.url;
  }
  const model = getServiceModel(id);
  if (!model) return { missing: "Your custom service has no model name yet." };
  const { key } = readServiceKey(id);
  if (info.keyRequired && !key) return { missing: `${info.label} is chosen, but no API key is set.` };
  return { ready: { id, baseUrl, model, key } };
}

export interface ServiceSummary {
  id: ServiceId | null;
  name: string | null;
  configured: boolean;
}

/** Safe for a paired phone as well: no address, no key details. */
export function summarizeService(): ServiceSummary {
  const id = getService();
  return { id, name: id ? LYRIC_SERVICES[id].name : null, configured: "ready" in resolveService() };
}

export interface ServiceDetails extends ServiceSummary {
  missing: string | null;
  address: string;
  setups: Record<ServiceId, { model: string; key: ServiceKeyDetails }>;
}

/** For Settings on the computer. */
export function describeService(): ServiceDetails {
  const state = resolveService();
  const setups = {} as ServiceDetails["setups"];
  for (const id of SERVICE_IDS) {
    setups[id] = { model: getServiceModel(id), key: describeServiceKey(id) };
  }
  return {
    ...summarizeService(),
    missing: "missing" in state ? state.missing : null,
    address: getCustomAddress(),
    setups,
  };
}
