(() => {
"use strict";
const QUESTION_ENDPOINT = "https://bxkl2p9jo7.execute-api.us-east-2.amazonaws.com/question";
  const questionForm = document.getElementById("question-form");
  const questionSubmit = document.getElementById("question-submit");
  const questionStatus = document.getElementById("question-status");

  questionForm?.addEventListener("submit", async event => {
    event.preventDefault();
    questionSubmit.disabled = true;
    questionStatus.textContent = "Sending your message…";
    const data = new FormData(questionForm);
    try {
      const response = await fetch(QUESTION_ENDPOINT, {
        method: "POST",
        headers: {"Content-Type":"application/json"},
        body: JSON.stringify({
          name: String(data.get("name") || "").trim(),
          email: String(data.get("email") || "").trim(),
          stlLink: String(data.get("stlLink") || "").trim(),
          message: String(data.get("message") || "").trim()
        })
      });
      if (!response.ok) throw new Error(`Question API returned ${response.status}.`);
      questionForm.reset();
      questionStatus.textContent = "Thanks! Your message has been sent.";
    } catch (error) {
      console.error("Unable to send question:", error);
      questionStatus.textContent = "We couldn't send that message yet. Please try again later.";
    } finally {
      questionSubmit.disabled = false;
    }
  });
})();
