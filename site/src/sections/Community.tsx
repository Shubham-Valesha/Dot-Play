import { useState } from "react";
import { Check, Copy, Heart, MessagesSquare, Star } from "lucide-react";
import { motion } from "motion/react";
import { DISCORD_URL, SPONSOR_URL, UPI_ID } from "../lib/community";
import { REPO_URL } from "../lib/github";

/** The UPI ID with a button that copies it; phones can also open their UPI app from the link. */
function UpiRow({ id }: { id: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(id);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* the ID is on screen to copy by hand */
    }
  };
  return (
    <div className="upi-row">
      <span className="upi-label">UPI (India)</span>
      <a className="upi-id" href={`upi://pay?pa=${encodeURIComponent(id)}&pn=${encodeURIComponent("dot(.)music")}&cu=INR`}>
        {id}
      </a>
      <button type="button" className="upi-copy" onClick={() => void copy()} aria-label="Copy the UPI ID">
        {copied ? <Check size={14} /> : <Copy size={14} />}
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

/** Where to talk to the people building and using the app, and how to back it. */
export function Community() {
  const cards = { initial: { opacity: 0, y: 24 }, whileInView: { opacity: 1, y: 0 }, viewport: { once: true, margin: "-80px" } };
  return (
    <section className="section" id="community" aria-labelledby="community-title">
      <p className="kicker">
        <span className="red-dot" /> Community
      </p>
      <h2 id="community-title" className="section-title">
        Built in the open, with the people who use it.
      </h2>
      <div className="community">
        <motion.article className="community-card" {...cards} transition={{ duration: 0.6 }}>
          <MessagesSquare size={22} aria-hidden="true" />
          <h3>Join the Discord</h3>
          <p>Updates as they ship, beta builds before release, and a place to ask for the feature you're missing. Most of the last update came from requests.</p>
          <div className="community-actions">
            <a className="btn btn-red" href={DISCORD_URL} target="_blank" rel="noreferrer">
              Join the Discord
            </a>
          </div>
        </motion.article>
        <motion.article className="community-card" {...cards} transition={{ duration: 0.6, delay: 0.08 }}>
          <Heart size={22} aria-hidden="true" />
          <h3>Support the project</h3>
          <p>dot(.)music is free and open source, built by one person. A star helps other people find it{SPONSOR_URL || UPI_ID ? ", and a tip keeps it going" : ""}.</p>
          <div className="community-actions">
            <a className="btn btn-ghost" href={REPO_URL} target="_blank" rel="noreferrer">
              <Star size={16} />
              Star on GitHub
            </a>
            {SPONSOR_URL && (
              <a className="btn btn-ghost" href={SPONSOR_URL} target="_blank" rel="noreferrer">
                <Heart size={16} />
                Sponsor on GitHub
              </a>
            )}
          </div>
          {UPI_ID && <UpiRow id={UPI_ID} />}
        </motion.article>
      </div>
    </section>
  );
}
