import { Helmet } from "react-helmet-async";
import GameScreen from "../game/GameScreen";

// playryvenox.com/game — same game screen as the CrazyGames version.
export default function GamePage({ soundEnabled, toggleSound }) {
  return (
    <>
      <Helmet>
        <title>Play – Ryvenox</title>
        <meta name="description" content="Play Ryvenox: click to launch campaigns, buy upgrades, earn passive income and climb the leaderboard." />
        <meta name="robots" content="noindex, follow" />
        <link rel="canonical" href="https://playryvenox.com/game" />
      </Helmet>
      <div className="game-page-web">
        {/* the site navbar already has the sound toggle */}
        <GameScreen soundEnabled={soundEnabled} />
      </div>
    </>
  );
}
