import { Link } from "react-router-dom";
import { PageHead } from "@/site/ui";
import { EMAIL, LEGAL, PHONE, TEL } from "@/site/data";

const STORED: [string, string][] = [
  ["Shop orders", "Your name, email address and phone number, what you order, how you want to receive it, your address if you choose delivery, and your instructions."],
  ["Ocean Shujaa registrations", "The name of the learner or group, the age if you give it, level and school, the name, phone number and email address of the parent, guardian or group leader, and what you tell us in the notes, such as allergies."],
  ["School accounts", "The school's name, type and county, and the name, email address and phone number of the person who manages it. We store the password in a scrambled form that we cannot read. Also the students the school adds: name and level and, if the school fills them in, age, class, notes and the contact details of a parent or guardian."],
  ["Abstracts", "The school, the names of the students, the name, email address and phone number of the teacher, the project, and the files you upload."],
  ["Messages", "Emails and WhatsApp messages you send us. The form on our contact page stores nothing: it opens your own email app."],
];

const Privacy = () => (
  <>
    <PageHead title="Privacy Policy" sub="What we do with the details you give us on this website." />
    <section className="sec">
      <div className="wrap doc">
        <p>This page is about the website of SIM-Lab Kenya (Science in Motion (K) Ltd), IOME001 Innovation Hub, Mombasa, Kenya. You can read the website without telling us who you are. We get your details when you send us one of the forms, or a message.</p>

        <h2>What we store</h2>
        <dl className="gl">
          {STORED.map(([what, details]) => <div key={what}><dt>{what}</dt><dd>{details}</dd></div>)}
        </dl>
        <p>Many of these details are about children. Please send them only as their parent, guardian, teacher or school.</p>

        <h2>What we use it for</h2>
        <ul>
          <li>To handle your order, registration or abstract, and to contact you about it by email, phone or WhatsApp.</li>
          <li>We can also send an email to everybody who ordered, registered or sent an abstract, for example with news about a program. Tell us if you do not want these emails.</li>
        </ul>

        <h2>Who sees it</h2>
        <ul>
          <li>SIM-Lab staff. Each of them signs in with their own account and sees the parts they work on.</li>
          <li>New orders, registrations and abstracts are also emailed to our office, and appear as a short message in our staff chat and on staff phones.</li>
          <li>A school sees only its own students.</li>
        </ul>

        <h2>Services we use</h2>
        <p>The details and files are on our own server. {LEGAL.hosting} These companies handle a part of it for us:</p>
        <ul>
          <li><b>Cloudflare</b> passes everything between your browser and this website, and the emails sent to our @simlabkenya.co.ke addresses.</li>
          <li><b>Resend</b> sends our emails, such as the confirmation of your order.</li>
          <li><b>WhatsApp</b> carries the messages between you and us there.</li>
          <li><b>Google</b> supplies the fonts of this website, so it sees your IP address, and it runs our mailbox {EMAIL}.</li>
        </ul>

        <h2>What stays in your browser</h2>
        <ul>
          <li>Your cart, and a note while an order is on its way.</li>
          <li>The sign-in of a school, until you sign out or close the tab, and whether you have seen the opening animation.</li>
          <li>This website has no advertising and does not follow what you do. It sets no cookies itself. Cloudflare can set one to keep robots out.</li>
        </ul>

        <h2>How long we keep it</h2>
        <p>{LEGAL.keep || "Nothing is deleted automatically: your details stay with us until we delete them by hand."} Backup copies can still hold them for a while after that.</p>

        <h2>Your say</h2>
        <p>You can ask us what we store about you, and ask us to correct or delete it. Write to <a href={`mailto:${EMAIL}`}>{EMAIL}</a> or call <a href={TEL}>{PHONE}</a>. Schools can also correct and remove their students themselves in the <Link to="/school/login">school portal</Link>.</p>
        {LEGAL.approved && <p>Last changed on {LEGAL.approved}.</p>}
      </div>
    </section>
  </>
);

export default Privacy;
