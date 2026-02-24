const data = {
    filename: 'test.glb',
    globalResolution: 1024,
    textureSettings: {}
};

try {
    const res = await fetch('http://localhost:3001/api/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
    });
    console.log(`STATUS: ${res.status}`);
    const text = await res.text();
    console.log(`RESPONSE: ${text.slice(0, 100)}`);
} catch (e) {
    console.error(e);
}
