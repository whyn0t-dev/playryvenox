import "@/App.css";
import "@/i18n";

import { BrowserRouter, Navigate, Routes, Route, useLocation } from "react-router-dom";
import { Suspense, lazy, useEffect, useState } from "react";
import { HelmetProvider } from "react-helmet-async";
import { AuthProvider, useAuth } from "./contexts/AuthContext";
import { Toaster } from "./components/ui/sonner";
import Navbar from "./components/Navbar";
import ProtectedRoute from "./components/ProtectedRoute";
import HomePage from "./pages/HomePage";
import LoginPage from "./pages/LoginPage";
import RegisterPage from "./pages/RegisterPage";
import GamePage from "./pages/GamePage";
import LeaderboardPage from "./pages/LeaderboardPage";

import AuthConfirmPage from "./pages/AuthPageConfirm";
import AboutPage from "./pages/AboutPage";
import FAQPage from "./pages/FAQPage";
import HowToPlay from "./pages/HowToPlay";
import PrivacyPolicyPage from "./pages/PrivacyPolicyPage";
import TermsPage from "./pages/TermsPage";
import LegalNoticePage from "./pages/LegalNoticePage";
import NotFoundPage from "./pages/NotFoundPage";
import Footer from "./components/Footer";

import AdBanner, { CONTENT_AD_SLOT } from "./components/AdBanner";
import GameScreen from "./game/GameScreen";
import GameLoader from "./components/GameLoader";
import { IS_CRAZYGAMES, capabilities, loadingStart } from "./platform/platform";
import { Loader2 } from "lucide-react";
import { Button } from "./components/ui/button";
import { useTranslation } from "react-i18next";

// The profile is downloaded only when opened.
const ProfilePage = lazy(() => import("./pages/ProfilePage"));
const PageLoader = () => (
  <div className="flex min-h-[50vh] items-center justify-center">
    <Loader2 className="h-8 w-8 animate-spin text-primary" />
  </div>
);

/* ---------------------------------------------------------------- web */
function WebApp({ soundEnabled, toggleSound }) {
  const location = useLocation();
  // AdSense rules: ads only on pages with real content (never on the 404,
  // legal pages, sign-in forms, the profile or inside the game)
  const adPages = ["/", "/how-to-play", "/faq", "/about", "/leaderboard"];
  const showAds = capabilities.externalAds && !!CONTENT_AD_SLOT && adPages.includes(location.pathname);

  return (
    <>
      <Navbar soundEnabled={soundEnabled} toggleSound={toggleSound} />
      <main>
        <Suspense fallback={<PageLoader />}>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/leaderboard" element={<LeaderboardPage />} />
          <Route path="/auth/confirm" element={<AuthConfirmPage />} />
          <Route path="/about" element={<AboutPage />} />
          <Route path="/faq" element={<FAQPage />} />
          <Route path="/how-to-play" element={<HowToPlay />} />
          <Route path="/privacy-policy" element={<PrivacyPolicyPage />} />
          <Route path="/terms" element={<TermsPage />} />
          <Route path="/legal-notice" element={<LegalNoticePage />} />
          {/* the 3D base was replaced by campaigns (inside the game screen) */}
          <Route path="/base" element={<Navigate to="/game" replace />} />
          <Route path="/game" element={<ProtectedRoute><GamePage soundEnabled={soundEnabled} toggleSound={toggleSound} /></ProtectedRoute>} />
          <Route path="/profile" element={<ProtectedRoute><ProfilePage /></ProtectedRoute>} />
          {/* old sitemap addresses */}
          <Route path="/play" element={<Navigate to="/game" replace />} />
          <Route path="/privacy" element={<Navigate to="/privacy-policy" replace />} />
          <Route path="/legal" element={<Navigate to="/legal-notice" replace />} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
        </Suspense>
      </main>
      {showAds && <AdBanner key={location.pathname} slot={CONTENT_AD_SLOT} style={{ margin: "24px auto 8px", maxWidth: "970px" }} />}
      <Footer />
    </>
  );
}

/* ---------------------------------------------------------- CrazyGames */
// One full-screen page: no navbar, footer, external links or external ads.
function CrazyGamesApp({ soundEnabled, toggleSound }) {
  const { t } = useTranslation();
  const { user, loading } = useAuth();

  if (loading || user === null) {
    return (
      <GameLoader fullScreen />
    );
  }
  if (!user) {
    return (
      <div className="flex h-[100dvh] flex-col items-center justify-center gap-3 p-6 text-center">
        <p>{t("game.errors.syncFailed")}</p>
        <Button onClick={() => window.location.reload()}>{t("common.retry")}</Button>
      </div>
    );
  }
  return <GameScreen soundEnabled={soundEnabled} toggleSound={toggleSound} />;
}

/* ---------------------------------------------------------------- root */
function readSoundPref() {
  try {
    const v = window.localStorage.getItem("soundEnabled");
    return v === null ? IS_CRAZYGAMES : v === "true"; // sound effects on by default on CrazyGames
  } catch (_) {
    return IS_CRAZYGAMES;
  }
}

function App() {
  const [soundEnabled, setSoundEnabled] = useState(readSoundPref);

  useEffect(() => {
    if (IS_CRAZYGAMES) loadingStart();
    // sound effects are muted during ads in GameScreen (onAdStateChange)
  }, []);

  const toggleSound = () => {
    setSoundEnabled((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem("soundEnabled", String(next));
      } catch (_) {}
      return next;
    });
  };

  return (
    <HelmetProvider>
      <AuthProvider>
        <div className={`App min-h-screen bg-background text-foreground ${IS_CRAZYGAMES ? "platform-crazygames" : ""}`}>
          <div className="app-background" />
          <BrowserRouter>
            {IS_CRAZYGAMES ? (
              <CrazyGamesApp soundEnabled={soundEnabled} toggleSound={toggleSound} />
            ) : (
              <WebApp soundEnabled={soundEnabled} toggleSound={toggleSound} />
            )}
          </BrowserRouter>
          <Toaster position={IS_CRAZYGAMES ? "top-center" : "bottom-right"} />
        </div>
      </AuthProvider>
    </HelmetProvider>
  );
}

export default App;
