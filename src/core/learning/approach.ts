import type { Profile } from "../work/profile.ts";

export const learningApproaches = {
	explain: { label: "Guided walkthrough", description: "Explore concepts and code through explanation cards, at your pace. No quizzes or required exercises." },
	checked: { label: "Guided practice", description: "Explore concepts and code, then use questions and exercises to check your understanding and get feedback." },
} as const;
export const approachLabel = (approach: Profile["learning"]["approach"]) => learningApproaches[approach].label;
