import axiosClient from "./axiosClient";

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Queues a duel submission and resolves with the verdict
export default async function submitDuel(roomId, body) {
  const { data } = await axiosClient.post(`/duel/submit/${roomId}`, body);

  for (let attempt = 0; attempt < 90; attempt++) {
    await wait(1000);
    const res = await axiosClient.get(`/duel/job/${data.jobId}`);
    if (res.status === 200) return res.data;
  }
  throw new Error("Judging is taking too long");
}