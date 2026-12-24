import { type Theme, THEMES } from './themes';

interface Props {
  theme: Theme;
  onThemeChange: (theme: Theme) => void;
}

/** Choix de l'univers. Il ne change que l'apparence, et l'adversaire le verra pendant la partie. */
export function ThemePicker({ theme, onThemeChange }: Props) {
  return (
    <fieldset className="theme-picker">
      <legend>Ton univers</legend>
      <div className="portals">
        {THEMES.map((choice) => (
          <label key={choice.id}>
            <img src={choice.portal} alt="" />
            <span className="portal-name">
              <input
                type="radio"
                name="theme"
                value={choice.id}
                checked={choice.id === theme.id}
                onChange={() => onThemeChange(choice)}
              />
              {choice.name}
            </span>
          </label>
        ))}
      </div>
      <p>{theme.description}</p>
    </fieldset>
  );
}
