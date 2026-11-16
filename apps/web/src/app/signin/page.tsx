import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Wordmark } from "../../components/Wordmark";
import { pageSession } from "../../server/page-session";
import { SignInForm } from "./SignInForm";
import styles from "./signin.module.css";

export const metadata: Metadata = { title: "Sign in" };
export const dynamic = "force-dynamic";

export default async function SignInPage() {
  if (await pageSession()) redirect("/alerts");
  return (
    <>
      <header className={styles.top}>
        <Wordmark />
      </header>
      <main className={styles.main}>
        <SignInForm />
      </main>
    </>
  );
}
