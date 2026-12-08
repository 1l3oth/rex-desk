import { useEffect } from 'react';
import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/signin')({ component: SignIn });

// The classic sign-in page (public/signin.html): the same box, drawn and run by the classic module itself,
// with its window bar, tabs, Google and GitHub buttons and the 3D scene.
function SignIn() {
  useEffect(() => {
    document.body.classList.add('signin-body');
    void import('../../../public/chat-signin.js');
    return () => document.body.classList.remove('signin-body');
  }, []);
  return <main className="signin" id="signin"><div className="boot">Opening Rex Desk…</div></main>;
}
