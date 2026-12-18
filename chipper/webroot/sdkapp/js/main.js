var colorPicker = new iro.ColorPicker("#picker", {
  width: 250,
  layout: [
    {
      component: iro.ui.Wheel,
    },
  ],
});

var stimRunning = false;

var urlParams = new URLSearchParams(window.location.search);
esn = urlParams.get("serial");

var client = new HttpClient();
getCurrentSettings();

function revealSdkActions() {
  var x = document.getElementById("sdkActions");
  x.style.display = "block";
}

const stimChart = document.getElementById("stimChart");
let myChart = new Chart(stimChart, {
  type: "line",
  data: {
    labels: [],
    datasets: [
      {
        label: "Stimulation",
        data: [],
        //backgroundColor: 'rgba(255, 99, 132, 0.2)',
        backgroundColor: "rgba(51, 237, 109, 1)",
        borderColor: "rgba(51, 237, 109, 1)",
        borderWidth: 1,
      },
    ],
  },
  options: {
    responsive: true,
    plugins: {
      legend: {
        display: false,
      },
    },
    scales: {
      y: {
        beginAtZero: true,
        min: 0.0,
        max: 1.0,
      },
    },
  },
});

let stimTimer = null;

function postQuiet(formURL) {
  fetch(formURL + (formURL.includes("?") ? "&" : "?") + "serial=" + esn, {
    method: "POST",
    keepalive: true,
  }).catch(() => {});
}

function startStim() {
  stopStim();
  let stimData = [];
  let inFlight = false;
  stimRunning = true;
  postQuiet("/api-sdk/begin_event_stream");
  stimTimer = setInterval(() => {
    if (inFlight) {
      return;
    }
    inFlight = true;
    fetch("/api-sdk/get_stim_status?serial=" + esn)
      .then((response) => response.json())
      .then((data) => {
        if (!stimRunning) {
          return;
        }
        stimData.push(data);
        if (stimData.length > 12) {
          stimData.shift();
        }
        myChart.data.labels = stimData.map(() => " ");
        myChart.data.datasets[0].data = stimData.slice();
        myChart.update();
      })
      .catch(() => {})
      .finally(() => {
        inFlight = false;
      });
  }, 500);
}

function stopStim() {
  if (stimTimer !== null) {
    clearInterval(stimTimer);
    stimTimer = null;
  }
  if (stimRunning) {
    stimRunning = false;
    postQuiet("/api-sdk/stop_event_stream");
  }
}

// display name (wire-pod only, doesn't rename the robot)
async function loadBotName() {
  const input = document.getElementById("botNameInput");
  try {
    const bots = await fetchActiveBots();
    const bot = bots.find((b) => b.esn.toLowerCase() === esn.toLowerCase());
    if (bot) {
      input.value = bot.display_name || "";
      // placeholder shows what's used when no display name is set
      input.placeholder = bot.display_name ? "Display name" : (bot.name || "Display name");
    }
  } catch (error) {
    console.error("Unable to load bot name:", error);
  }
}

async function postBotName(name) {
  try {
    const response = await fetch(
      "/api-sdk/set_bot_name?serial=" + encodeURIComponent(esn) + "&name=" + encodeURIComponent(name),
      { method: "POST" }
    );
    if (!response.ok) {
      throw new Error("bad response: " + response.status);
    }
    const data = (await response.text()).trim();
    if (data !== "success") {
      alert("Unable to set name: " + data.replace(/^error:\s*/, ""));
      return;
    }
    await loadBotName();
  } catch (error) {
    console.error("Unable to set bot name:", error);
    alert("Unable to set name: " + error.message);
  }
}

function saveBotName() {
  const name = document.getElementById("botNameInput").value.trim();
  if (name === "") {
    alert("Name cannot be blank. Use Reset to go back to the default name.");
    return;
  }
  postBotName(name);
}

function clearBotName() {
  postBotName("");
}

// 1.6-claude firmware settings: the robot describes them, and the controls are built from that.
async function claudeConfigRequest(key, value) {
  const status = document.getElementById("claudeConfigStatus");
  status.textContent = key ? "Saving..." : "Loading...";
  let url = "/api-sdk/claude_config?serial=" + encodeURIComponent(esn);
  if (key) {
    url += "&key=" + encodeURIComponent(key) + "&value=" + encodeURIComponent(JSON.stringify(value));
  }
  try {
    const response = await fetch(url, { method: "POST" });
    const data = await response.json();
    if (data.error) {
      status.textContent = "Unable to " + (key ? "save" : "load") + ": " + data.error;
      if (key) {
        loadClaudeConfig(true);  // put the controls back as the robot has them
      } else {
        document.getElementById("claudeConfigBody").textContent = "";
      }
      return;
    }
    renderClaudeConfig(data);
    status.textContent = key ? "Saved." : "";
  } catch (error) {
    console.error("1.6-claude settings:", error);
    status.textContent = "Unable to reach wire-pod: " + error.message;
  }
}

function claudeConfigControl(s) {
  const save = (v) => claudeConfigRequest(s.key, v);
  let input;
  if (s.type === "bool") {
    input = document.createElement("input");
    input.type = "checkbox";
    input.checked = s.value === true;
    input.onchange = () => {
      if (input.checked && s.confirmOn && !confirm(s.confirmOn)) {
        input.checked = false;
        return;
      }
      save(input.checked);
    };
  } else if (s.type === "choice") {
    input = document.createElement("select");
    for (const c of s.choices || []) {
      const o = document.createElement("option");
      o.value = o.textContent = c;
      input.appendChild(o);
    }
    input.value = s.value;
    input.onchange = () => save(input.value);
  } else if (s.type === "colour") {
    input = document.createElement("input");
    input.type = "color";
    input.value = /^#[0-9a-fA-F]{6}$/.test(s.value) ? s.value : "#808080";
    input.onchange = () => save(input.value.toUpperCase());
  } else if ((s.type === "int" || s.type === "float") && s.min !== undefined && s.max !== undefined) {
    // A slider, with its value beside it; saved when let go.
    input = document.createElement("span");
    const range = document.createElement("input");
    range.type = "range";
    range.min = s.min;
    range.max = s.max;
    range.step = s.type === "int" ? "1" : String(Math.min(0.01, (s.max - s.min) / 100));
    range.value = s.value;
    const shown = document.createElement("span");
    shown.className = "claude-value";
    shown.textContent = s.value;
    range.oninput = () => { shown.textContent = range.value; };
    range.onchange = () => save(Number(range.value));
    input.appendChild(range);
    input.appendChild(shown);
  } else if (s.type === "int" || s.type === "float") {
    input = document.createElement("input");
    input.type = "number";
    input.step = s.type === "int" ? "1" : "any";
    input.value = s.value;
    input.onchange = () => save(Number(input.value));
  } else {
    input = document.createElement("input");
    input.type = "text";
    input.value = s.value;
    input.onchange = () => save(input.value);
  }
  return input;
}

function renderClaudeConfig(data) {
  const body = document.getElementById("claudeConfigBody");
  body.textContent = "";
  const groups = new Map();
  for (const s of data.settings || []) {
    if (!groups.has(s.group)) {
      const g = document.createElement("div");
      g.className = "claude-group";
      const h = document.createElement("h3");
      h.textContent = s.group;
      g.appendChild(h);
      body.appendChild(g);
      groups.set(s.group, g);
    }
    const row = document.createElement("div");
    row.className = "claude-setting";
    const label = document.createElement("label");
    const input = claudeConfigControl(s);
    if (s.type === "bool") {
      label.appendChild(input);
      label.appendChild(document.createTextNode(" " + s.title));
    } else {
      label.appendChild(document.createTextNode(s.title));
      label.appendChild(input);
    }
    row.appendChild(label);
    if (s.set) {
      const reset = document.createElement("button");
      reset.className = "claude-default";
      reset.textContent = "Default";
      reset.title = "Back to the default (" + JSON.stringify(s.default) + ")";
      reset.onclick = () => claudeConfigRequest(s.key, null);
      row.appendChild(reset);
    }
    if (s.help) {
      const help = document.createElement("div");
      help.className = "claude-help";
      help.textContent = s.help;
      row.appendChild(help);
    }
    if (s.key === "voice.pitch" || s.key === "voice.rate") {
      const test = document.createElement("button");
      test.className = "claude-default";
      test.textContent = "Test";
      test.title = "Hear the voice with these settings";
      test.onclick = () => testClaudeVoice(test);
      label.appendChild(test);
    }
    groups.get(s.group).appendChild(row);
  }
  if (!body.firstChild) {
    body.textContent = "This robot's firmware has no settings to show.";
  }
}

// The Test button by the voice sliders: take control (the SDK can only speak with it), say a line,
// give control back. The robot picks up a new pitch or speed within 2 s of it being set.
async function testClaudeVoice(button) {
  const base = "/api-sdk/";
  const q = "?serial=" + esn;
  const line = "Hello there! I am a Vector robot and my voice sounds like this.";
  button.disabled = true;
  try {
    await fetch(base + "assume_behavior_control" + q + "&priority=high", { method: "POST" });
    await new Promise((r) => setTimeout(r, 1500));
    await fetch(base + "say_text" + q + "&text=" + encodeURIComponent(line), { method: "POST" });
  } finally {
    await fetch(base + "release_behavior_control" + q, { method: "POST" });
    button.disabled = false;
  }
}

// The robot's own actions (e.g. "Call a Triangle gathering"), on the Actions page.
async function loadClaudeActions() {
  const box = document.getElementById("claudeActions");
  const status = document.getElementById("claudeActionsStatus");
  box.textContent = "";
  status.textContent = "";
  try {
    const response = await fetch("/api-sdk/claude_config?serial=" + encodeURIComponent(esn), { method: "POST" });
    const data = await response.json();
    if (data.error || !(data.actions || []).length) {
      return;  // older firmware: nothing to add
    }
    const groups = new Map();
    for (const a of data.actions) {
      if (!groups.has(a.group)) {
        const g = document.createElement("div");
        g.className = "claude-group";
        const h = document.createElement("h3");
        h.textContent = a.group;
        g.appendChild(h);
        box.appendChild(g);
        groups.set(a.group, g);
      }
      const b = document.createElement("button");
      b.textContent = a.title;
      b.title = a.help || "";
      b.onclick = () => runClaudeAction(a.key);
      groups.get(a.group).appendChild(b);
    }
  } catch (error) {
    console.error("1.6-claude actions:", error);
  }
}

async function runClaudeAction(key) {
  const status = document.getElementById("claudeActionsStatus");
  status.textContent = "Asking...";
  try {
    const response = await fetch("/api-sdk/claude_config?serial=" + encodeURIComponent(esn) +
      "&action=" + encodeURIComponent(key), { method: "POST" });
    const data = await response.json();
    status.textContent = data.error ? "Unable to: " + data.error : data.done;
  } catch (error) {
    status.textContent = "Unable to reach wire-pod: " + error.message;
  }
}

function loadClaudeConfig(keepStatus) {
  const status = document.getElementById("claudeConfigStatus");
  const before = status.textContent;
  claudeConfigRequest("", null).then(() => {
    if (keepStatus) status.textContent = before;
  });
}

const sectionHooks = {
  "section-stim": { enter: startStim, leave: stopStim },
  "section-name": { enter: loadBotName },
  "section-claude": { enter: () => loadClaudeConfig(false) },
  "section-actions": { enter: loadClaudeActions },
};

let currentSection = null;

function showSection(id) {
  const target = document.getElementById(id);
  if (!target) {
    return;
  }
  const changed = currentSection !== id;
  const prev = sectionHooks[currentSection];
  if (changed && prev && prev.leave) {
    prev.leave();
  }
  var headings = document.getElementsByClassName("toggleable-section");
  for (var i = 0; i < headings.length; i++) {
    headings[i].style.display = "none";
  }
  target.style.display = "block";
  try {
    updateColor(id);
  } catch (e) {
    console.error(e);
  }
  currentSection = id;
  const next = sectionHooks[id];
  if (changed && next && next.enter) {
    next.enter();
  }
}

window.addEventListener("pagehide", stopStim);

function sendForm(formURL) {
  let xhr = new XMLHttpRequest();
  if (formURL.includes("?")) {
    formURL = formURL + "&serial=" + esn;
  } else {
    formURL = formURL + "?serial=" + esn;
  }
  xhr.open("POST", formURL);
  xhr.setRequestHeader("Content-Type", "application/x-www-form-urlencoded");
  xhr.send();
  xhr.onload = function () {
    getCurrentSettings();
  };
}

function getPhotos() {
  photoSection = document.getElementById("photoSection");
  let xhr = new XMLHttpRequest();
  xhr.open("POST", "/api-sdk/get_image_ids?serial=" + esn);
  xhr.setRequestHeader("Content-Type", "application/x-www-form-urlencoded");
  xhr.send();
  xhr.onload = function () {
    photoSection.innerHTML = "";
    if (xhr.response == "null") {
      var noPhotos = document.createElement("p");
      noPhotos.innerHTML =
        "No photos found. Tell Vector to take a photo, then refresh the list.";
      photoSection.appendChild(noPhotos);
      return;
    }
    imageIds = JSON.parse(xhr.response);
    for (var i = 0; i < imageIds.length; i++) {
      imgId = imageIds[i];
      var thumb = document.createElement("div");
      var thumbLink = document.createElement("a");
      var thumbPic = document.createElement("img");
      var thumbDelete = document.createElement("button");
      thumbPic.src = "/api-sdk/get_image_thumb?serial=" + esn + "&id=" + imgId;
      //thumb.classList = "center"
      thumbLink.classList = "center";
      thumbDelete.classList = "center";
      thumbLink.href = "/api-sdk/get_image?serial=" + esn + "&id=" + imgId;
      thumbLink.appendChild(thumbPic);
      thumbDelete.onclick = function () {
        deletePhoto(imgId);
      };
      thumbDelete.innerHTML = "Delete";
      thumb.appendChild(thumbLink);
      thumb.appendChild(thumbDelete);
      photoSection.appendChild(thumb);
    }
  };
}

function deletePhoto(id) {
  if (confirm("Are you sure?")) {
    // run code here
    let xhr = new XMLHttpRequest();
    xhr.open("POST", "/api-sdk/delete_image?serial=" + esn + "&id=" + id);
    xhr.setRequestHeader("Content-Type", "application/x-www-form-urlencoded");
    xhr.send();
    xhr.onload = function () {
      getPhotos();
    };
  }
}

function goToControlPage() {
  window.location.href = "./control.html?serial=" + esn;
}

function sendLocation() {
  locationInput = document.getElementById("locationInput").value;
  if (locationInput == "") {
    alert("Location cannot be blank.");
    return;
  }
  let xhr = new XMLHttpRequest();
  xhr.open(
    "POST",
    "/api-sdk/location?serial=" + esn + "&location=" + locationInput
  );
  xhr.setRequestHeader("Content-Type", "application/x-www-form-urlencoded");
  xhr.send();
  xhr.onload = function () {
    getCurrentSettings();
  };
}

function sendTimeZone() {
  timezone = document.getElementById("tzInput").value;
  if (timezone == "") {
    alert("Time zone cannot be blank.");
    return;
  }
  let xhr = new XMLHttpRequest();
  xhr.open("POST", "/api-sdk/timezone?serial=" + esn + "&timezone=" + timezone);
  xhr.setRequestHeader("Content-Type", "application/x-www-form-urlencoded");
  xhr.send();
  xhr.onload = function () {
    getCurrentSettings();
  };
}

function sendCustomColor() {
  var pickerHue = colorPicker.color.hue;
  var pickerSat = colorPicker.color.saturation;
  var sendHue = pickerHue / 360;
  var sendHue = sendHue.toFixed(3);
  var sendSat = pickerSat / 100;
  var sendSat = sendSat.toFixed(3);
  let data = "hue=" + sendHue + "&" + "sat=" + sendSat;
  let xhr = new XMLHttpRequest();
  xhr.open("POST", "/api-sdk/custom_eye_color?serial=" + esn);
  xhr.setRequestHeader("Content-Type", "application/x-www-form-urlencoded");
  xhr.send(data);
  xhr.onload = function () {
    getCurrentSettings();
  };
}

function updateStats() {
  let xhr = new XMLHttpRequest();
  xhr.open("POST", "/api-sdk/get_robot_stats?serial=" + esn);
  xhr.setRequestHeader("Content-Type", "application/x-www-form-urlencoded");
  xhr.setRequestHeader("Cache-Control", "no-cache, no-store, max-age=0");
  xhr.responseType = "json";
  xhr.send();
  xhr.onload = function () {
    var statsJson = JSON.stringify(xhr.response);
    var jdocthing = JSON.parse(statsJson);
    var jdocSecs = jdocthing["Alive.seconds"];
    var secondsInADay = 24 * 60 * 60; // Total seconds in a day
    var jdocDays = Math.round(jdocSecs / secondsInADay);
    var jdocTrigger = jdocthing["BStat.ReactedToTriggerWord"];
    var featuresUsed = jdocthing["FeatureType.Utility"];
    var petMs = jdocthing["Pet.ms"];
    var cmMoved = jdocthing["Stim.CumlPosDelta"];

    var s1 = document.getElementById("statsSection");
    s1.innerHTML = "";
    var s1p1 = document.createElement("p");
    s1p1.textContent = "Days alive: " + jdocDays;
    var s1p2 = document.createElement("p");
    s1p2.textContent = "Reacted to trigger word: " + jdocTrigger + " times";
    var s1p3 = document.createElement("p");
    s1p3.textContent = "Utility features used: " + featuresUsed;
    var s1p4 = document.createElement("p");
    s1p4.textContent = "Seconds petted: " + Math.round(petMs / 1000);
    var s1p5 = document.createElement("p");
    s1p5.textContent = "Distance moved (cm): " + Math.round(cmMoved / 100);
    s1.appendChild(s1p1);
    s1.appendChild(s1p2);
    s1.appendChild(s1p3);
    s1.appendChild(s1p4);
    s1.appendChild(s1p5);
    //{
    //    "Alive.seconds" : 1619,
    //    "BStat.ReactedToTriggerWord" : 17,
    //    "FeatureType.Utility" : 2,
    //    "Pet.ms" : 3480,
    //    "Stim.CumlPosDelta" : 11148
    // }
  };
}

function getCurrentSettings() {
  updateStats();
  let xhr = new XMLHttpRequest();
  xhr.open("POST", "/api-sdk/get_sdk_settings?serial=" + esn);
  xhr.setRequestHeader("Content-Type", "application/x-www-form-urlencoded");
  xhr.setRequestHeader("Cache-Control", "no-cache, no-store, max-age=0");
  xhr.responseType = "json";
  xhr.send();
  xhr.onload = function () {
    var jdocSdkSettingsResponse1 = JSON.stringify(xhr.response);
    jdocSdk = JSON.parse(jdocSdkSettingsResponse1);
    let xhr2 = new XMLHttpRequest();
    if (jdocSdk["custom_eye_color"]) {
      var customECE = jdocSdk["custom_eye_color"]["enabled"];
      var customECH = jdocSdk["custom_eye_color"]["hue"];
      var customECS = jdocSdk["custom_eye_color"]["saturation"];
    }
    eyeColorS = jdocSdk["eye_color"];
    var volumeS = jdocSdk["master_volume"];
    var localeS = jdocSdk["locale"];
    var timeSetS = jdocSdk["clock_24_hour"];
    var tempFormatS = jdocSdk["temp_is_fahrenheit"];
    var buttonS = jdocSdk["button_wakeword"];
    var location = jdocSdk["default_location"];
    var timezone = jdocSdk["time_zone"];
    if (jdocSdk["custom_eye_color"]) {
      if (`${customECE}` == "true") {
        var setHue = customECH * 360;
        var setHue = setHue.toFixed(3);
        var setSat = customECS * 100;
        var setSat = setSat.toFixed(3);
        colorPicker.color.hsl = { h: setHue, s: setSat, l: 50 };
        var eyeColorT = "Custom";
      } else {
        if (`${eyeColorS}` == 0) {
          eyeColorT = "Teal";
        } else if (`${eyeColorS}` == 1) {
          eyeColorT = "Orange";
        } else if (`${eyeColorS}` == 2) {
          eyeColorT = "Yellow";
        } else if (`${eyeColorS}` == 3) {
          eyeColorT = "Lime Green";
        } else if (`${eyeColorS}` == 4) {
          eyeColorT = "Azure Blue";
        } else if (`${eyeColorS}` == 5) {
          eyeColorT = "Purple";
        } else if (`${eyeColorS}` == 6) {
          eyeColorT = "Other Green";
        } else {
          eyeColorT = "none";
        }
      }
    } else {
      if (`${eyeColorS}` == 0) {
        eyeColorT = "Teal";
      } else if (`${eyeColorS}` == 1) {
        eyeColorT = "Orange";
      } else if (`${eyeColorS}` == 2) {
        eyeColorT = "Yellow";
      } else if (`${eyeColorS}` == 3) {
        eyeColorT = "Lime Green";
      } else if (`${eyeColorS}` == 4) {
        eyeColorT = "Azure Blue";
      } else if (`${eyeColorS}` == 5) {
        eyeColorT = "Purple";
      } else if (`${eyeColorS}` == 6) {
        eyeColorT = "Other Green";
      } else {
        eyeColorT = "none";
      }
    }
    if (`${volumeS}` == 0) {
      var volumeT = "Mute";
    } else if (`${volumeS}` == 1) {
      var volumeT = "Low";
    } else if (`${volumeS}` == 2) {
      var volumeT = "Medium Low";
    } else if (`${volumeS}` == 3) {
      var volumeT = "Medium";
    } else if (`${volumeS}` == 4) {
      var volumeT = "Medium High";
    } else if (`${volumeS}` == 5) {
      var volumeT = "High";
    } else {
      var volumeT = "none";
    }
    if (`${timeSetS}` == "false") {
      var timeSetT = "12 Hour";
    } else {
      var timeSetT = "24 Hour";
    }
    if (`${tempFormatS}` == "true") {
      var tempFormatT = "Fahrenheit";
    } else {
      var tempFormatT = "Celsius";
    }
    if (`${buttonS}` == 0) {
      var buttonT = "Hey Vector";
    } else {
      var buttonT = "Alexa";
    }

    var s1 = document.getElementById("currentVolume");
    const s1P = document.createElement("p");
    document.getElementById(volumeT).checked = true;

    var s2 = document.getElementById("currentEyeColor");
    const s2P = document.createElement("p");
    if (eyeColorT != "none" && eyeColorT != "Custom") {
      document.getElementById(eyeColorT).checked = true;
    }

    var s3 = document.getElementById("currentLocale");
    const s3P = document.createElement("p");
    document.getElementById(localeS).checked = true;

    var s4 = document.getElementById("currentTimeSet");
    const s4P = document.createElement("p");
    document.getElementById(timeSetT).checked = true;

    var s5 = document.getElementById("currentTempFormat");
    const s5P = document.createElement("p");
    document.getElementById(tempFormatT).checked = true;

    var s6 = document.getElementById("currentButton");
    const s6P = document.createElement("p");
    document.getElementById(buttonT).checked = true;

    var s10 = document.getElementById("currentLocation");
    const s10P = document.createElement("p");
    s10P.textContent = "Current Location Setting: " + `${location}`;
    document.getElementById("locationInput").placeholder = `${location}`;
    s10.innerHTML = "";
    s10.appendChild(s10P);

    var s11 = document.getElementById("currentTimeZone");
    const s11P = document.createElement("p");
    s11P.textContent = "Current Time Zone Setting: " + `${timezone}`;
    document.getElementById("tzInput").value = `${timezone}`;
    s11.innerHTML = "";
    s11.appendChild(s11P);
  };
}

renderBotStatus(esn);
