import { lazy, Suspense } from "react";
import { BrowserRouter, Route, Routes } from "react-router";
import { Toaster } from "./components/ui/sonner";
import { Library } from "./components/library/library";
import { ClipPage } from "./components/clip-page";
import { TrimPage } from "./components/trim/trim-page";
import {
  SettingsPage,
  SharedLinksPage,
} from "./components/settings/settings-page";
import { SharedPage } from "./components/viewer/shared-page";
import { RequireAuth } from "./components/auth/require-auth";
import { ShowcasePage } from "./components/showcase/showcase-page";
import { StandardsPage } from "./components/standards/standards-page";
import { HomeRoute } from "./components/team/home-route";
import { JoinPage } from "./components/team/join-page";
import { TeamClipPage } from "./components/team/team-clip-page";
import { TeamSettingsPage } from "./components/team/team-settings";

// Labs: suggested-keyframes accuracy test (only loaded when visited).
const KeyframeAccuracyPage = lazy(
  () => import("./features/keyframe-suggest/accuracy-page"),
);

export default function App() {
  return (
    <BrowserRouter>
      <div className="min-h-screen w-full bg-background text-foreground">
        <Routes>
          <Route path="/" element={<RequireAuth><HomeRoute /></RequireAuth>} />
          <Route path="/library" element={<RequireAuth><Library /></RequireAuth>} />
          <Route path="/team/:id" element={<RequireAuth><TeamClipPage /></RequireAuth>} />
          <Route path="/join/:token" element={<JoinPage />} />
          <Route path="/clip/:id" element={<RequireAuth><ClipPage /></RequireAuth>} />
          <Route path="/clip/:id/trim" element={<RequireAuth><TrimPage /></RequireAuth>} />
          <Route path="/showcase" element={<RequireAuth><ShowcasePage /></RequireAuth>} />
          <Route path="/standards" element={<RequireAuth><StandardsPage /></RequireAuth>} />
          <Route path="/settings" element={<RequireAuth><SettingsPage /></RequireAuth>} />
          <Route path="/settings/team" element={<RequireAuth><TeamSettingsPage /></RequireAuth>} />
          <Route
            path="/settings/shared"
            element={<RequireAuth><SharedLinksPage /></RequireAuth>}
          />
          <Route path="/j/:token" element={<SharedPage kind="clip" />} />
          <Route path="/d/:token" element={<SharedPage kind="day" />} />
          <Route path="/d/:token/:n" element={<SharedPage kind="day" />} />
          <Route
            path="/labs/keyframe-accuracy"
            element={
              <RequireAuth>
                <Suspense fallback={null}>
                  <KeyframeAccuracyPage />
                </Suspense>
              </RequireAuth>
            }
          />
          <Route path="*" element={<RequireAuth><Library /></RequireAuth>} />
        </Routes>
      </div>
      <Toaster position="top-center" />
    </BrowserRouter>
  );
}
