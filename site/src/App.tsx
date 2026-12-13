import { Analytics } from "@vercel/analytics/react";
import { useRepoInfo } from "./lib/github";
import { Community } from "./sections/Community";
import { Hero } from "./sections/Hero";
import { Nav } from "./sections/Nav";
import { BuiltLight, Faq, FinalCta, Footer, Install } from "./sections/Rest";
import { Showcase } from "./sections/Showcase";
import { Snow } from "./sections/Snow";

export function App() {
  const info = useRepoInfo();
  return (
    <>
      <a className="skip-link" href="#main">Skip to content</a>
      <Nav info={info} />
      <main id="main">
        <Hero info={info} />
        <Showcase />
        <BuiltLight />
        <Install info={info} />
        <Community />
        <Faq />
        <FinalCta info={info} />
      </main>
      <Footer />
      <Snow />
      {/* Vercel Web Analytics: page views, no cookies. */}
      <Analytics />
    </>
  );
}
