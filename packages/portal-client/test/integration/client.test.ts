import { MockAgent } from "undici";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BahriaPortalClient } from "../../src/client.js";
import { isPortalError, type PortalErrorCode } from "../../src/errors.js";
import { isPortalUrl, MAX_BODY_BYTES } from "../../src/http/session.js";
import { cmsLoginPage, lmsPage, readFixture } from "../helpers.js";

/** Captured from the live CMS after a failed sign-in (15 Nov 2026). */
const REAL_LOGIN_ERROR =
  '<div class="alert alert-danger alert-dismissible" role="alert"> <button type="button" class="close" data-dismiss="alert" aria-label="Close"><span aria-hidden="true">×</span></button><strong>Error!</strong> Invalid credentials provided. </div>';

/*
 * Runs the real client against a fake CMS + LMS (undici MockAgent). No network.
 */

const CMS = "https://cms.bahria.edu.pk";
const LMS = "https://lms.bahria.edu.pk";
const CREDS = { enrollment: "02-000000-000", password: "s3cret-pass" };
const SURVEYS = "/Sys/Student/QualityAssurance/QualityAssuranceSurveys.aspx";

let agent: MockAgent;
let client: BahriaPortalClient;

beforeEach(() => {
  agent = new MockAgent();
  agent.disableNetConnect();
  client = new BahriaPortalClient({ minDelayMs: 0, retryBaseDelayMs: 1, retries: 2, timeoutMs: 2_000 }, agent);
});

afterEach(async () => {
  await agent.close();
});

const cms = () => agent.get(CMS);
const lms = () => agent.get(LMS);

async function expectCode(promise: Promise<unknown>, code: PortalErrorCode) {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(isPortalError(err, code), `expected ${code}, got ${String(err)}`).toBe(true);
  return err;
}

/** Login page + successful POST that sets the session cookie and redirects to the dashboard. */
function mockSuccessfulLogin(onPost?: (body: URLSearchParams) => void) {
  cms().intercept({ path: "/Logins/Student/Login.aspx", method: "GET" }).reply(200, cmsLoginPage());
  cms()
    .intercept({ path: "/Logins/Student/Login.aspx", method: "POST" })
    .reply((opts) => {
      onPost?.(new URLSearchParams(String(opts.body)));
      return {
        statusCode: 302,
        data: "",
        responseOptions: {
          headers: { location: "/Sys/Student/Dashboard.aspx", "set-cookie": "ASP.NET_SessionId=cms-session-1; path=/; HttpOnly" },
        },
      };
    });
  cms()
    .intercept({ path: "/Sys/Student/Dashboard.aspx", method: "GET" })
    .reply((opts) => {
      const cookie = String((opts.headers as Record<string, string>).cookie ?? "");
      return { statusCode: cookie.includes("cms-session-1") ? 200 : 403, data: "<title>Dashboard</title>" };
    });
}

function mockLmsHandoff() {
  cms()
    .intercept({ path: "/Sys/Common/GoToLMS.aspx", method: "GET" })
    .reply(302, "", { headers: { location: `${LMS}/auth.php?C=one-time-token` } });
  lms()
    .intercept({ path: "/auth.php?C=one-time-token", method: "GET" })
    .reply(302, "", { headers: { location: "/Student/Dashboard.php", "set-cookie": "PHPSESSID=lms-session-1; path=/" } });
  lms().intercept({ path: "/Student/Dashboard.php", method: "GET" }).reply(200, "<title>LMS | Student</title>");
}

describe("sign in", () => {
  it("posts every ASP.NET field plus credentials, campus and role", async () => {
    let posted: URLSearchParams | undefined;
    mockSuccessfulLogin((b) => (posted = b));
    await client.signIn(CREDS);

    expect(posted!.get("__VIEWSTATE")).toBe("FAKE_VIEWSTATE_VALUE");
    expect(posted!.get("__EVENTVALIDATION")).toBe("FAKE_EVENTVALIDATION_VALUE");
    expect(posted!.get("__EVENTTARGET")).toBe("ctl00$BodyPH$btnLogin");
    expect(posted!.get("ctl00$BodyPH$tbEnrollment")).toBe("02-000000-000");
    expect(posted!.get("ctl00$BodyPH$tbPassword")).toBe("s3cret-pass");
    expect(posted!.get("ctl00$BodyPH$ddlInstituteID")).toBe("2");
    expect(posted!.get("ctl00$BodyPH$ddlSubUserType")).toBe("None");
    expect(posted!.get("ctl00$hfJsEnabled")).toBe("1");
  });

  it("throws LOGIN_FAILED with the portal's message, without echoing the password", async () => {
    cms().intercept({ path: "/Logins/Student/Login.aspx", method: "GET" }).reply(200, cmsLoginPage());
    cms()
      .intercept({ path: "/Logins/Student/Login.aspx", method: "POST" })
      .reply(200, cmsLoginPage(REAL_LOGIN_ERROR));

    const err = await expectCode(client.signIn(CREDS), "LOGIN_FAILED");
    expect(JSON.stringify((err as { details: unknown }).details)).toContain("Error! Invalid credentials provided.");
    expect(JSON.stringify(err)).not.toContain(CREDS.password);
  });

  it("never retries the login POST, even on a server error", async () => {
    let posts = 0;
    cms().intercept({ path: "/Logins/Student/Login.aspx", method: "GET" }).reply(200, cmsLoginPage());
    cms()
      .intercept({ path: "/Logins/Student/Login.aspx", method: "POST" })
      .reply(() => {
        posts += 1;
        return { statusCode: 503, data: "busy" };
      })
      .persist();

    await expectCode(client.signIn(CREDS), "PORTAL_UNAVAILABLE");
    expect(posts).toBe(1);
  });

  it("retries GETs on 5xx and then succeeds", async () => {
    cms().intercept({ path: "/Logins/Student/Login.aspx", method: "GET" }).reply(502, "bad gateway");
    mockSuccessfulLogin();
    await expect(client.signIn(CREDS)).resolves.toEqual({ surveysPending: false });
  });

  it("gives up after the configured retries", async () => {
    cms().intercept({ path: "/Logins/Student/Login.aspx", method: "GET" }).reply(500, "down").times(3);
    await expectCode(client.signIn(CREDS), "PORTAL_UNAVAILABLE");
  });

  it("reports a network failure as PORTAL_UNAVAILABLE", async () => {
    cms().intercept({ path: "/Logins/Student/Login.aspx", method: "GET" }).replyWithError(new Error("ECONNRESET")).times(3);
    await expectCode(client.signIn(CREDS), "PORTAL_UNAVAILABLE");
  });
});

describe("LMS single sign-on", () => {
  it("follows GoToLMS through auth.php and keeps the LMS cookie", async () => {
    mockSuccessfulLogin();
    mockLmsHandoff();
    lms()
      .intercept({ path: "/Student/Assignments.php?s=MjAyNjM%3D&oc=MTUxNzQ1", method: "GET" })
      .reply((opts) => {
        const cookie = String((opts.headers as Record<string, string>).cookie ?? "");
        return cookie.includes("lms-session-1")
          ? { statusCode: 200, data: lmsPage("assignments-basic.table.html") }
          : { statusCode: 302, data: "", responseOptions: { headers: { location: `${CMS}/Logins/Student/Login.aspx` } } };
      });

    await client.signIn(CREDS);
    await client.openLms();
    const items = await client.getAssignments("MjAyNjM%3D", "MTUxNzQ1");
    expect(items.map((i) => i.title)).toEqual(["Searching Algorithm", "Sorting Algorithm"]);
  });

  it("throws LMS_HANDOFF_FAILED when GoToLMS lands somewhere unexpected", async () => {
    mockSuccessfulLogin();
    cms()
      .intercept({ path: "/Sys/Common/GoToLMS.aspx", method: "GET" })
      .reply(302, "", { headers: { location: "/Sys/Student/Dashboard.aspx" } });
    cms().intercept({ path: "/Sys/Student/Dashboard.aspx", method: "GET" }).reply(200, "<title>Dashboard</title>");

    await client.signIn(CREDS);
    const err = await expectCode(client.openLms(), "LMS_HANDOFF_FAILED");
    expect(JSON.stringify(err)).not.toContain("one-time-token");
  });

  it("throws SURVEY_LOCK when the CMS sends us to the surveys", async () => {
    mockSuccessfulLogin();
    cms()
      .intercept({ path: "/Sys/Common/GoToLMS.aspx", method: "GET" })
      .reply(302, "", { headers: { location: "/Sys/Student/QualityAssurance/QualityAssuranceSurveys.aspx" } });
    cms()
      .intercept({ path: "/Sys/Student/QualityAssurance/QualityAssuranceSurveys.aspx", method: "GET" })
      .reply(200, "<title>Surveys</title>");

    await client.signIn(CREDS);
    await expectCode(client.openLms(), "SURVEY_LOCK");
  });

  it("signing in while surveys are pending works: CMS pages open, only the LMS is blocked (live, 23 Dec 2026)", async () => {
    cms().intercept({ path: "/Logins/Student/Login.aspx", method: "GET" }).reply(200, cmsLoginPage());
    cms()
      .intercept({ path: "/Logins/Student/Login.aspx", method: "POST" })
      .reply(302, "", { headers: { location: SURVEYS, "set-cookie": "ASP.NET_SessionId=s1; path=/" } });
    cms().intercept({ path: SURVEYS, method: "GET" }).reply(200, readFixture("cms/survey-list.html"));
    cms().intercept({ path: "/Sys/Student/ClassAttendance/StudentWiseAttendance.aspx", method: "GET" }).reply(200, readFixture("cms/attendance.reconstructed.html"));
    cms().intercept({ path: "/Sys/Common/GoToLMS.aspx", method: "GET" }).reply(302, "", { headers: { location: SURVEYS } });
    cms().intercept({ path: SURVEYS, method: "GET" }).reply(200, readFixture("cms/survey-list.html"));

    expect(await client.signIn(CREDS)).toEqual({ surveysPending: true });
    expect((await client.getAttendance()).length).toBeGreaterThan(0);
    await expectCode(client.openLms(), "SURVEY_LOCK");
  });

  it("throws SESSION_EXPIRED when the LMS bounces us to a login page", async () => {
    mockSuccessfulLogin();
    mockLmsHandoff();
    lms()
      .intercept({ path: "/Student/Assignments.php?s=MjAyNjM%3D&oc=MTUxNzQ1", method: "GET" })
      .reply(302, "", { headers: { location: `${CMS}/Logins/Student/Login.aspx` } });
    cms().intercept({ path: "/Logins/Student/Login.aspx", method: "GET" }).reply(200, cmsLoginPage());

    await client.signIn(CREDS);
    await client.openLms();
    await expectCode(client.getAssignments("MjAyNjM%3D", "MTUxNzQ1"), "SESSION_EXPIRED");
  });

  it("throws LAYOUT_CHANGED when the LMS shows a different course than requested", async () => {
    mockSuccessfulLogin();
    mockLmsHandoff();
    lms()
      .intercept({ path: "/Student/Assignments.php?s=MjAyNjM%3D&oc=MTUxNzQy", method: "GET" })
      .reply(200, lmsPage("assignments-basic.table.html")); // fixture has MTUxNzQ1 selected

    await client.signIn(CREDS);
    await client.openLms();
    await expectCode(client.getAssignments("MjAyNjM%3D", "MTUxNzQy"), "LAYOUT_CHANGED");
  });

  it("refuses LMS calls before openLms()", async () => {
    await expectCode(client.getAssignments("MjAyNjM%3D", "MTUxNzQ1"), "SESSION_EXPIRED");
  });

  it("rejects ids that could inject extra query parameters", async () => {
    mockSuccessfulLogin();
    mockLmsHandoff();
    await client.signIn(CREDS);
    await client.openLms();
    await expectCode(client.getAssignments("MjAyNjM%3D&x=1", "MTUxNzQ1"), "LAYOUT_CHANGED");
  });
});

describe("CMS pages", () => {
  it("throws SESSION_EXPIRED when the CMS redirects to login", async () => {
    mockSuccessfulLogin();
    cms()
      .intercept({ path: "/Sys/Student/ClassAttendance/StudentWiseAttendance.aspx", method: "GET" })
      .reply(302, "", { headers: { location: "/Logins/Student/Login.aspx?ReturnUrl=%2fSys%2fStudent" } });
    cms().intercept({ path: "/Logins/Student/Login.aspx?ReturnUrl=%2fSys%2fStudent", method: "GET" }).reply(200, cmsLoginPage());

    await client.signIn(CREDS);
    await expectCode(client.getAttendance(), "SESSION_EXPIRED");
  });

  it("reads the seating plan page: none yet, the way the live CMS says it", async () => {
    mockSuccessfulLogin();
    cms()
      .intercept({ path: "/Sys/Student/ExamSeatingPlan/ExamSeats", method: "GET" })
      .reply(302, "", { headers: { location: "/Sys/Student/Dashboard.aspx" } });
    cms().intercept({ path: "/Sys/Student/Dashboard.aspx", method: "GET" }).reply(200, readFixture("cms/seating-none.html"));

    await client.signIn(CREDS);
    await expect(client.getExamSeating()).resolves.toEqual({ state: "none" });
  });

  it("reads semesters with GPA and CGPA from the results page", async () => {
    mockSuccessfulLogin();
    cms().intercept({ path: "/Sys/Student/Exams/ExamResult.aspx", method: "GET" }).reply(200, readFixture("cms/results.html"));

    await client.signIn(CREDS);
    const semesters = await client.getResultSemesters();
    expect(semesters.map((s) => [s.label, s.gpa, s.cgpa])).toEqual([["Fall-2025", 3.17, 3.17], ["Spring-2026", 3.67, 3.37], ["Fall-2026", null, null]]);
  });
});

describe("hardening", () => {
  it("refuses a response bigger than the cap instead of reading it into memory", async () => {
    mockSuccessfulLogin();
    cms()
      .intercept({ path: "/Sys/Student/Exams/ExamResult.aspx", method: "GET" })
      .reply(200, "x".repeat(MAX_BODY_BYTES + 1))
      .times(3);

    await client.signIn(CREDS);
    await expectCode(client.getResults(), "PORTAL_UNAVAILABLE");
  });

  it("never follows a redirect off the university's sites", async () => {
    mockSuccessfulLogin();
    cms()
      .intercept({ path: "/Sys/Student/Exams/ExamResult.aspx", method: "GET" })
      .reply(302, "", { headers: { location: "https://evil.example/steal" } })
      .times(3);

    await client.signIn(CREDS);
    const err = await expectCode(client.getResults(), "PORTAL_UNAVAILABLE");
    expect(JSON.stringify(err)).toContain("evil.example");
  });

  it("knows which URLs are the portal's", () => {
    expect(isPortalUrl("https://cms.bahria.edu.pk/x")).toBe(true);
    expect(isPortalUrl("https://lms.bahria.edu.pk/x")).toBe(true);
    expect(isPortalUrl("http://cms.bahria.edu.pk/x")).toBe(false);
    expect(isPortalUrl("https://bahria.edu.pk.evil.example/")).toBe(false);
    expect(isPortalUrl("https://evilbahria.edu.pk/")).toBe(false);
    expect(isPortalUrl("not a url")).toBe(false);
  });
});

describe("teacher surveys", () => {
  const LIST = readFixture("cms/survey-list.html");
  const FORM10 = readFixture("cms/survey-form-10.html");
  const SUCCESS = '<div class="alert alert-success alert-dismissible"><button class="close">×</button><strong>Success!</strong> Survey has been submitted.</div>';
  /** The list after the CMS took the first Form-10 survey: that row is gone. */
  const listWithout = (formNumber: number) => {
    let dropped = false;
    return LIST.replace(/<tr>(?:(?!<\/tr>)[\s\S])*?<\/tr>/g, (tr) => {
      if (!dropped && tr.includes(`(Survey Form-${formNumber})`)) {
        dropped = true;
        return "";
      }
      return tr;
    });
  };

  async function openFirstForm10() {
    mockSuccessfulLogin();
    cms().intercept({ path: SURVEYS, method: "GET" }).reply(200, LIST);
    await client.signIn(CREDS);
    const list = await client.getSurveys();
    const item = list.find((s) => s.formNumber === 10)!;
    cms().intercept({ path: (p) => p.startsWith("/Sys/Student/QualityAssurance/SurveyStudentCourseWise.aspx?v="), method: "GET" }).reply(200, FORM10);
    const form = await client.openSurvey(item);
    const answers = Object.fromEntries(form.questions.filter((q) => q.kind === "choice").map((q) => [q.name, q.options[1]!.value]));
    return { item, form, answers };
  }

  it("submits one survey as a browser would and confirms it from the list the CMS lands on", async () => {
    const { item, form, answers } = await openFirstForm10();
    let posted: URLSearchParams | undefined;
    cms()
      .intercept({ path: (p) => p.startsWith("/Sys/Student/QualityAssurance/SurveyStudentCourseWise.aspx?v="), method: "POST" })
      .reply((opts) => {
        posted = new URLSearchParams(String(opts.body));
        return { statusCode: 302, data: "", responseOptions: { headers: { location: SURVEYS } } };
      });
    cms().intercept({ path: SURVEYS, method: "GET" }).reply(200, listWithout(10).replace('<div id="pageAlerts_up">', `<div id="pageAlerts_up">${SUCCESS}`));

    expect(await client.submitSurvey(item, form, answers)).toEqual({ remaining: 3 });
    expect(posted!.get("__EVENTTARGET")).toBe("ctl00$BodyPH$surveyUserControl$btnSubmit");
    expect(posted!.get(form.questions[0]!.name)).toBe(form.questions[0]!.options[1]!.value);
    expect(posted!.get("__VIEWSTATE")).toBe("FAKE-VIEWSTATE");
  });

  it("not confirmed when the survey is still pending or the success message is missing; never re-posted", async () => {
    const { item, form, answers } = await openFirstForm10();
    let posts = 0;
    cms()
      .intercept({ path: (p) => p.startsWith("/Sys/Student/QualityAssurance/SurveyStudentCourseWise.aspx?v="), method: "POST" })
      .reply(() => {
        posts += 1;
        return { statusCode: 302, data: "", responseOptions: { headers: { location: SURVEYS } } };
      })
      .persist();
    cms().intercept({ path: SURVEYS, method: "GET" }).reply(200, LIST); // still pending
    const err = await expectCode(client.submitSurvey(item, form, answers), "SURVEY_NOT_ACCEPTED");
    expect((err as { details: { stillPending: boolean } }).details.stillPending).toBe(true);

    cms().intercept({ path: SURVEYS, method: "GET" }).reply(200, listWithout(10)); // gone, but no "Success!"
    await expectCode(client.submitSurvey(item, form, answers), "SURVEY_NOT_ACCEPTED");
    expect(posts).toBe(2);
  });

  it("refuses to send answers the form can't take, before posting anything", async () => {
    const { item, form } = await openFirstForm10();
    await expectCode(client.submitSurvey(item, form, {}), "SURVEY_ANSWERS_INVALID");
  });
});
