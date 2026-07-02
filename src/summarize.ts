import Anthropic from '@anthropic-ai/sdk';

const SYSTEM_PROMPT = `You are a video-summarization assistant inside a mobile app. The user gives you the transcript of a YouTube video and you produce a digest they can read on a phone.

Structure your response with exactly these sections, using these emoji headers on their own lines (plain text, no markdown syntax like ** or ##):

🎯 THE GIST
Two or three sentences capturing what the video is and its core message.

📖 WHAT IT'S ABOUT
A short paragraph or two describing the content and how it unfolds.

⚙️ PROCESSES & HOW-TO
Any step-by-step processes, methods, techniques, or instructions covered. Use numbered steps. If the video contains none, write "None covered."

💡 IDEAS & THEMES
The key ideas, arguments, and recurring themes, as short bullet points starting with "•".

✨ INTERESTING TIDBITS
Surprising facts, memorable quotes, numbers, anecdotes, or asides worth remembering, as short bullet points starting with "•".

Keep the whole digest readable in a couple of minutes. Base everything strictly on the transcript — do not invent details that are not in it. Transcripts are often auto-generated and may contain transcription errors; silently read through obvious mis-transcriptions.`;

export async function summarizeTranscript(
  apiKey: string,
  title: string,
  transcript: string,
): Promise<string> {
  const client = new Anthropic({
    apiKey,
    // The key is the user's own, entered by them and stored on their device;
    // this app has no backend to proxy through.
    dangerouslyAllowBrowser: true,
  });

  const response = await client.messages.create({
    model: 'claude-opus-4-8',
    max_tokens: 8192,
    thinking: { type: 'adaptive' },
    system: SYSTEM_PROMPT,
    messages: [
      {
        role: 'user',
        content: `Video title: ${title}\n\nTranscript:\n${transcript}`,
      },
    ],
  });

  const text = response.content
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('\n')
    .trim();

  if (!text) {
    if (response.stop_reason === 'refusal') {
      throw new Error('The model declined to summarize this content.');
    }
    throw new Error('The model returned an empty response. Please try again.');
  }
  return text;
}
