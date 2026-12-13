-- Preview setup, Magic Edit, and the student trial all read definition.previewExample.
-- Seed missing examples without changing any of the template's runtime prompts.
with examples(system_id, legacy_name, sample) as (values
  ('11111111-1111-4111-8111-000000000001'::uuid, null::text, '{
    "title":"How plants make food",
    "instructions":"Imagine explaining this to a classmate who is growing a bean plant.",
    "question":"How does a bean plant make sugar? What does it take in from the air and soil, and how does sunlight help?",
    "rubric":[{"item":"Identify carbon dioxide from the air and water from the soil.","points":2},{"item":"Explain that sunlight supplies the energy the plant uses to make sugar.","points":1}]
  }'::jsonb),
  ('11111111-1111-4111-8111-000000000002', null, '{
    "title":"Which material keeps water warm?",
    "instructions":"Use the measurements to reach a conclusion. Be ready to explain what the experiment can and cannot show.",
    "question":"Two identical cups start at 80 °C. After ten minutes the wool-wrapped cup is at 68 °C and the bare cup is at 53 °C. Which cup lost less heat? Use both temperature changes as evidence and name one condition that must be kept the same for a fair test.",
    "rubric":[{"item":"Calculate the temperature drops of 12 °C and 27 °C.","points":2},{"item":"Use the smaller drop to support the conclusion about insulation.","points":1},{"item":"Identify a relevant control, such as the volume of water.","points":1}]
  }'),
  ('11111111-1111-4111-8111-000000000003', null, '{
    "title":"Book a planetarium visit",
    "instructions":"You are calling a planetarium. Your conversation partner works at the ticket desk.",
    "question":"Ask about two available showtimes, explain when you can visit, and confirm a booking for you and a friend.",
    "rubric":[{"item":"Ask a clear question about showtimes.","points":1},{"item":"Respond to the options and explain your preference.","points":1},{"item":"Confirm the time and number of tickets.","points":1}]
  }'),
  ('11111111-1111-4111-8111-000000000004', null, '{
    "title":"Review a temperature-averaging function",
    "instructions":"Upload a PDF showing a short function that calculates the mean of a list of temperatures. You can use this Python example: def mean(readings): return sum(readings) / len(readings).",
    "question":"Walk through your function with readings of 16, 20, and 24. What happens with an empty list? Explain how you would handle that case and test your change.",
    "rubric":[{"item":"Trace the calculation and obtain a mean of 20.","points":1},{"item":"Explain the empty-input behavior of the submitted code.","points":1},{"item":"Propose a test with a specific input and expected outcome.","points":1}]
  }'),
  ('11111111-1111-4111-8111-000000000005', null, '{
    "title":"Trace a claim to its evidence",
    "instructions":"Read a passage in the attached document. Choose a claim and note where you found it.",
    "question":"What does the author want you to understand? Point to a specific sentence, figure, or example in the document and explain how it supports your interpretation.",
    "rubric":[{"item":"State a claim that is present in the attached document.","points":1},{"item":"Identify a specific supporting passage or figure.","points":1},{"item":"Explain the connection between the evidence and the claim.","points":2}]
  }'),
  (null, 'image conversation', '{
    "title":"Read a field sketch",
    "instructions":"Picture this field sketch: a pond has a dark band of reeds along one edge, a heron standing in the shallows, and ripples around its feet.",
    "question":"Describe two details you could point to in the sketch. What might the heron be doing? Which detail supports your idea, and what would you need to observe to check it?",
    "rubric":[{"item":"Describe two visible details from the scene.","points":2},{"item":"Distinguish an observation from an inference about the heron.","points":1},{"item":"Suggest a further observation that would test the inference.","points":1}]
  }'),
  (null, 'assignment viva', '{
    "title":"Defend an experiment design",
    "instructions":"Upload a short report or plan for an experiment you designed. Include your research question and method.",
    "question":"What were you trying to find out? Point to one decision in your submitted method, defend it, and explain how a different choice could affect the result.",
    "rubric":[{"item":"State the research question from the submission.","points":1},{"item":"Justify a specific design decision with reference to the method.","points":2},{"item":"Explain a plausible effect of an alternative design.","points":1}]
  }'),
  (null, 'viva activity', '{
    "title":"Explain a finding from your report",
    "instructions":"Upload a brief investigation report that includes a result you can discuss.",
    "question":"Which finding in your report matters most? Show where your evidence comes from, explain your reasoning, and identify one limit on your conclusion.",
    "rubric":[{"item":"Identify a finding and locate its evidence in the report.","points":2},{"item":"Explain how the evidence supports the finding.","points":1},{"item":"Identify a relevant limitation.","points":1}]
  }'),
  (null, 'coding assignment viva', '{
    "title":"Explain a rainfall counter",
    "instructions":"Upload code that counts days with rainfall above a threshold. Include the comparison your program uses.",
    "question":"Trace your program for daily rainfall of 0, 5, and 9 mm with a threshold of 5 mm. Which days count, and which line determines what happens at exactly 5 mm?",
    "rubric":[{"item":"Trace each input using the submitted code.","points":2},{"item":"Explain the equality case using the actual comparison.","points":1},{"item":"Describe a boundary test and its expected result.","points":1}]
  }'),
  (null, 'coding assignment viva - mcq', '{
    "title":"Predict the output of a loop",
    "instructions":"Upload a PDF containing this Python loop:\n\ncount = 0\nfor value in [2, 4, 4, 7]:\n    if value > 4:\n        count += 1",
    "question":"Choose the final count: A) 1, B) 2, or C) 3. Explain your choice by tracing the loop. Which answer would be correct if the comparison included values equal to 4?",
    "rubric":[{"item":"Choose A and identify 7 as the only value greater than 4.","points":1},{"item":"Choose C for the revised comparison and account for both occurrences of 4.","points":2}]
  }')
)
update public.activity_templates t
set definition = jsonb_set(t.definition, '{previewExample}', e.sample || '{"language":"en"}'::jsonb)
from examples e
where t.status = 'active' and not (t.definition ? 'previewExample')
  and ((t.owner_scope = 'system' and t.id = e.system_id)
    or (t.owner_scope <> 'system' and t.forked_from is null and lower(trim(t.name)) = e.legacy_name));

-- Existing clones predate these samples. Future clones copy the definition on creation.
update public.activity_templates t
set definition = jsonb_set(t.definition, '{previewExample}', source.definition->'previewExample')
from public.activity_templates source
where t.forked_from = source.id and t.status = 'active'
  and not (t.definition ? 'previewExample') and source.definition ? 'previewExample';
