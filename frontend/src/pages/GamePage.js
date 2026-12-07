import Seo from "../components/Seo";
import GameScreen from "../game/GameScreen";

// playryvenox.com/game — same game screen as the CrazyGames version.
export default function GamePage({ soundEnabled, toggleSound }) {
  return (
    <>
      <Seo page="/game" />
      <div className="game-page-web">
        {/* the site navbar already has the sound toggle */}
        <GameScreen soundEnabled={soundEnabled} />
      </div>
    </>
  );
}
