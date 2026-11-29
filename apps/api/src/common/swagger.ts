// Published operation IDs start with the controller's class name. The lyrics routes
// used to live in TracksController, so they keep that prefix for generated clients.
export function operationIdFactory(
  controllerKey: string,
  methodKey: string,
): string {
  const prefix =
    controllerKey === "LyricsController" ? "TracksController" : controllerKey;
  return `${prefix}_${methodKey}`;
}
