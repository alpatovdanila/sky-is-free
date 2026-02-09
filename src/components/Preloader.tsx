import { useState, useEffect } from "react";

interface PreloaderProps {
  ready: boolean;
}

const Preloader = ({ ready }: PreloaderProps) => {
  const [visible, setVisible] = useState(true);
  const [fadeOut, setFadeOut] = useState(false);

  useEffect(() => {
    if (ready) {
      // Start fade out
      setFadeOut(true);
      // Remove from DOM after fade animation
      const timer = setTimeout(() => setVisible(false), 800);
      return () => clearTimeout(timer);
    }
  }, [ready]);

  if (!visible) return null;

  return (
    <div className={`preloader ${fadeOut ? "preloader-fadeout" : ""}`}>
      <div className="preloader-content">
        <div className="preloader-spinner" />
        <div className="preloader-text">Loading...</div>
      </div>
    </div>
  );
};

export default Preloader;
