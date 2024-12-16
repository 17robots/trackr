export default function Home() {
  return (
    <div>
      {[1,2,3,4].map(i => <div key={i}>Hello Trackr</div>)}
    </div>
  );
}
