import { useEffect, useRef, useState } from 'react';

// 로딩 표시 기준 (styles/motion.css, components/PageLoading.jsx와 함께 쓴다)
// - 이 시간 안에 끝나는 로딩은 스피너를 아예 띄우지 않는다 (빠른 새로고침에서 깜빡이지 않게)
export const SPIN_DELAY_MS = 400;
// - 한 번 띄운 스피너는 이 시간만큼은 유지한다 (뜨자마자 사라지는 깜빡임 방지)
export const SPIN_MIN_DURATION_MS = 500;

/**
 * 로딩 중인지(loading)를 받아, 스피너를 지금 보여 줄지 돌려준다.
 * loading이 delay 넘게 이어질 때만 true가 되고, true가 되면 minDuration 동안은 유지한다.
 */
export default function useSpinDelay(loading, { delay = SPIN_DELAY_MS, minDuration = SPIN_MIN_DURATION_MS } = {}) {
  const [show, setShow] = useState(false);
  const shownAt = useRef(0);

  useEffect(() => {
    if (loading && !show) {
      const t = setTimeout(() => {
        shownAt.current = Date.now();
        setShow(true);
      }, delay);
      return () => clearTimeout(t);
    }
    if (!loading && show) {
      const left = minDuration - (Date.now() - shownAt.current);
      if (left <= 0) {
        setShow(false);
        return undefined;
      }
      const t = setTimeout(() => setShow(false), left);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [loading, show, delay, minDuration]);

  return show;
}
