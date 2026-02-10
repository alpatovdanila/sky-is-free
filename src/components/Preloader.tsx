import { useState, useEffect } from "react";

interface PreloaderProps {
  ready: boolean;
  status: string;
  onStart: () => void;
}

const Preloader = ({ ready, status, onStart }: PreloaderProps) => {
  const [visible, setVisible] = useState(true);
  const [fadeOut, setFadeOut] = useState(false);

  useEffect(() => {
    if (fadeOut) {
      const timer = setTimeout(() => setVisible(false), 800);
      return () => clearTimeout(timer);
    }
  }, [fadeOut]);

  const handleStart = () => {
    setFadeOut(true);
    onStart();
  };

  if (!visible) return null;

  return (
    <div className={`preloader ${fadeOut ? "preloader-fadeout" : ""}`}>
      <div className="preloader-content">
        {ready ? (
          <button className="preloader-start" onClick={handleStart}>
            Start
          </button>
        ) : (
          <>
            <div className="preloader-spinner" />
            <div className="preloader-text">{status}</div>
          </>
        )}
      </div>
    </div>
  );
};

export default Preloader;
