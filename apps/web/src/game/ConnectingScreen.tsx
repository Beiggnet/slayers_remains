export function ConnectingScreen({ isRetrying }: { isRetrying: boolean }) {
  // Toujours présent : un lecteur d'écran n'annonce que ce qui change dans un élément déjà là.
  return <p role="status">{isRetrying && 'Le serveur ne répond pas. Nouvel essai en cours…'}</p>;
}
