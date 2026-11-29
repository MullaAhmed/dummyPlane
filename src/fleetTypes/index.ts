/**
 * Fleet types (docs/design/fleets.md): the model, its readers, its storage per project, and the templates. The
 * Fleet's prompt and the plan (later cards) build on these names. The picker ("Fleet", "Link a fleet", the palette) reads
 * `useFleetTypeChoices` and stores a pick through `fleetTypeIdFor`; a Fleet's header reads `useFleetType`. Settings ›
 * Fleets is `FleetTypesSection`, loaded on its own by the settings registry.
 */
export {
  EMPTY_PROJECT_FLEET_TYPES,
  fleetTypesKey,
  GENERIC_NAME,
  GENERIC_SWITCHES,
  type FleetPhase,
  type FleetRole,
  type FleetRoleTemplate,
  type FleetSwitches,
  type FleetType,
  type FleetTypeTemplate,
  type ProjectFleetTypes,
} from "./types";
export { isGenericName, MAX_ROLE_NAME, readFleetPhase, readFleetRole, readFleetSwitches, readFleetType, readProjectFleetTypes, sameName } from "./read";
export { readSavedFleetTypes, saveFleetTypes } from "./ipc";
export { createFleetTypesStore, FleetTypeError, fleetTypesStore, useFleetTypes, type FleetTypeErrorCode, type FleetTypeInput, type FleetTypePatch, type FleetTypesState } from "./store";
export { createFromTemplate, type FleetTypeFromTemplate } from "./fromTemplate";
export { FLEET_TYPE_TEMPLATES } from "./templates";
export { fleetTypesMessages } from "./messages";
export { fleetTypeIdFor, useFleetTypeChoices } from "./choice";
export { useFleetType, type FleetTypeOfNode } from "./useFleetType";
