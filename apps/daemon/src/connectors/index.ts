// Public API of the connector framework. Connectors themselves are not listed here:
// any `*.connector.ts` file under this folder is registered automatically (registry.ts).
export { defineConnector, ConnectorError, isConnector } from './define.js';
export type {
  Connector,
  ConnectorContext,
  ConnectorDef,
  OptionsProvider,
  ValidationScope,
} from './define.js';
export { createContext } from './context.js';
export { ConnectorRegistry, loadRegistry, paramsJsonSchema } from './registry.js';
export type { ValidationResult, ParseResult } from './registry.js';
