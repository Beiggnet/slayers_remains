import { useEffect, useRef } from 'react';

const GAME_NAME = 'Slayers Remains';

/**
 * Titre de l'écran, le même élément d'un écran à l'autre. Il reçoit le focus à chaque changement :
 * sinon, le bouton cliqué disparaît et le clavier repart du haut de la page.
 */
export function ScreenTitle({ title }: { title: string }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const shownTitle = useRef(title);

  useEffect(() => {
    document.title = title === GAME_NAME ? GAME_NAME : `${title} - ${GAME_NAME}`;
    // Pas au premier affichage : la page vient de s'ouvrir.
    if (shownTitle.current !== title) heading.current?.focus();
    shownTitle.current = title;
  }, [title]);

  return (
    <h1 ref={heading} tabIndex={-1}>
      {title}
    </h1>
  );
}
